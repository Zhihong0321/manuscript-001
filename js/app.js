(() => {
  /* ───── state ───── */
  const DEFAULT_VARIANTS = [
    { code: 'zh', label: '中', longLabel: '中文' },
    { code: 'en', label: 'EN', longLabel: 'ENG' },
  ];
  let currentBook = detectBookId(); // book slug from URL or null
  let bookMeta = null; // loaded from /api/books/:id
  let bookVariants = DEFAULT_VARIANTS;
  let currentLang = localStorage.getItem('ebook-lang') || 'zh';
  let chapters = []; // loaded from API
  let currentChapterIdx = 0;
  let chapterCache = {}; // cache fetched content: { 'fake-god:zh:ch1': {...}, ... }
  let userPickedFontSize = false;
  let isRestoringScroll = false;
  let hasCoverBookmark = false;

  function lsGet(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }
  function lsSet(k, v) { try { localStorage.setItem(k, v); } catch (e) {} }

  function getBookmark(bookId) {
    if (!bookId) return null;
    try {
      const raw = lsGet('ebook-bookmark-' + bookId);
      return raw ? JSON.parse(raw) : null;
    } catch (e) { return null; }
  }

  function getLastRead() {
    try {
      const raw = lsGet('ebook-last-read');
      return raw ? JSON.parse(raw) : null;
    } catch (e) { return null; }
  }

  function findVisibleAnchor() {
    if (!readerArticle || window.scrollY <= 80) return null;
    const els = readerArticle.querySelectorAll('.af-case[id], section[id]');
    let lastId = null;
    for (let i = 0; i < els.length; i++) {
      const rect = els[i].getBoundingClientRect();
      if (rect.top <= 120) lastId = els[i].id;
      else break;
    }
    return lastId;
  }

  function saveBookmark() {
    if (isRestoringScroll || document.body.dataset.current !== 'reader') return;
    if (!currentBook || !chapters.length) return;
    const ch = chapters[currentChapterIdx];
    if (!ch || ch.id === 'support' || ch.id.endsWith('-support')) return;
    const h = document.documentElement;
    const max = h.scrollHeight - h.clientHeight;
    const scrollRatio = max > 0 ? Math.min(1, Math.max(0, h.scrollTop / max)) : 0;
    const anchorId = findVisibleAnchor();
    const slug = bookMeta?.slug || currentBook;
    const payload = {
      bookId: bookMeta?.id || currentBook,
      slug,
      chapterId: ch.id,
      chapterTitle: ch.title || '',
      scrollRatio: Math.round(scrollRatio * 10000) / 10000,
      anchorId,
      variant: currentLang,
      updatedAt: Date.now(),
    };
    lsSet('ebook-bookmark-' + currentBook, JSON.stringify(payload));
    if (slug && slug !== currentBook) lsSet('ebook-bookmark-' + slug, JSON.stringify(payload));
    lsSet('ebook-last-read', JSON.stringify({
      bookId: payload.bookId,
      slug,
      chapterId: ch.id,
      chapterTitle: ch.title || '',
      updatedAt: payload.updatedAt,
    }));
  }

  let toastTimer = null;
  function showResumeToast(text) {
    const el = document.getElementById('resumeToast');
    if (!el || !text) return;
    el.textContent = text;
    el.classList.add('is-visible');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove('is-visible'), 3200);
  }

  function detectBookId() {
    const m = window.location.pathname.match(/^\/books\/([^/]+)/);
    return m ? m[1] : null; // null = store view
  }

  function isEnglishUI() { return currentLang === 'en'; }
  function uiLangKey() { return isEnglishUI() ? 'en' : 'zh'; }
  function isEditionBook() { return bookVariants.some(v => v.code !== 'zh' && v.code !== 'en'); }

  function parseVariants(meta) {
    if (meta && meta.variants_json) {
      try {
        const parsed = typeof meta.variants_json === 'string' ? JSON.parse(meta.variants_json) : meta.variants_json;
        if (Array.isArray(parsed) && parsed.length > 0) return parsed;
      } catch (e) { /* fallback */ }
    }
    return DEFAULT_VARIANTS;
  }

  /* ───── i18n (UI strings only — no book content here anymore) ───── */
  const i18n = {
    zh: {
      storeTitle: '书　房', storeSubtitle: '著作与灵修读物',
      storeOpen: '翻 开', storeContinue: '继 续 阅 读', storeLoading: '加载中…',
      openBook: '翻 开 此 书', continueBook: '继 续 阅 读', viewToc: '查 看 目 录', tocLabel: 'CONTENTS',
      tocTitle: '目　　录', prevChapter: '← 上 一 章', nextChapter: '下 一 章 →',
      signoff: '章 · 终', settingsTitle: '阅 读 设 置', fontSize: '字 号',
      lineHeight: '行 距', theme: '主 题', lang: '语 言',
      share: '分享此书', shareTitle: '版 权 声 明',
      shareBody1: '© 2026 颜志鸿 Gan Zhihong. All rights reserved.',
      shareBody2: '本书内容受版权法保护。未经作者书面授权，不得以任何形式复制、修改、翻译、商业使用或重新出版本书内容。',
      shareRule1: '联系作者：<a href="https://wa.me/601121000099" target="_blank" rel="noopener" style="color:var(--accent);text-decoration:underline;text-underline-offset:3px;">WhatsApp 601121000099</a>',
      shareRule2: '但如果你愿意把这本书分享给你认识的人——<strong>转发这个网站链接，欢迎。</strong>这是作者的心愿。',
      shareRule3: '', shareWa: '通过 WhatsApp 分享', shareContact: '反馈或联系作者：',
      coverVol: 'Volume One', coverAudience: ['写给教牧', '传道人', '教会领袖'],
      coverSubtitle: '一面镜子',
      coverTitle: ['原来我们', '都在<span class="accent">侍奉</span>', '假　神'],
      coverVerse: '耶和华对摩西说：<br/>「你下山吧，因为你从埃及地<br/>领出来的百姓已经败坏了。」',
      coverVerseRef: '出埃及记 32:7',
      coverImage: '/image/golden_calf.png',
      coverYear: '初版　·　2026', backCover: '返回封面', backToc: '返回目录',
      tocCrumb: '目　录 · CONTENTS', editing: '编 辑 中',
      editingMsg: '本章内容正在编排中。完整内容将在后续版本更新。',
      loading: '加载中…',
    },
    en: {
      storeTitle: 'Library', storeSubtitle: 'Works & Devotional Reads',
      storeOpen: 'OPEN', storeContinue: 'CONTINUE', storeLoading: 'Loading…',
      openBook: 'OPEN BOOK', continueBook: 'CONTINUE READING', viewToc: 'TABLE OF CONTENTS', tocLabel: 'CONTENTS',
      tocTitle: 'Contents', prevChapter: '← PREV', nextChapter: 'NEXT →',
      signoff: '— END —', settingsTitle: 'READING SETTINGS', fontSize: 'Size',
      lineHeight: 'Spacing', theme: 'Theme', lang: 'Lang',
      share: 'Share', shareTitle: 'COPYRIGHT',
      shareBody1: '© 2026 颜志鸿 Gan Zhihong. All rights reserved.',
      shareBody2: 'The content of this book is protected by copyright. No part may be reproduced, modified, translated, used commercially, or republished without written permission from the author.',
      shareRule1: 'Contact the author: <a href="https://wa.me/601121000099" target="_blank" rel="noopener" style="color:var(--accent);text-decoration:underline;text-underline-offset:3px;">WhatsApp 601121000099</a>',
      shareRule2: 'But if you want to share this book with someone you know — <strong>sharing this website link is welcome.</strong> That is the author\'s wish.',
      shareRule3: '', shareWa: 'Share via WhatsApp', shareContact: 'Feedback or contact author:',
      coverVol: 'Volume One', coverAudience: ['For pastors', 'preachers', 'church leaders'],
      coverSubtitle: 'A Mirror',
      coverTitle: ['Are We', 'Actually <span class="accent">Serving</span>', 'a Fake God?'],
      coverVerse: 'The LORD said to Moses:<br/>"Go down, because your people,<br/>whom you brought up out of Egypt,<br/>have become corrupt."',
      coverVerseRef: 'Exodus 32:7',
      coverImage: '/image/golden_calf.png',
      coverYear: 'First Edition · 2026', backCover: 'Back to cover', backToc: 'Back to contents',
      tocCrumb: 'CONTENTS', editing: 'IN PROGRESS',
      editingMsg: 'This chapter is being prepared. Full content will be available in a future update.',
      loading: 'Loading…',
    }
  };


  function t(key) { return (i18n[uiLangKey()] || i18n.zh)[key] || (i18n.zh)[key] || key; }

  /* ───── API helpers ───── */
  const API_BASE = '/api';

  async function fetchBookMeta() {
    try {
      const res = await fetch(`${API_BASE}/books/${currentBook}`);
      if (res.ok) return res.json();
    } catch (e) { /* fallback to defaults */ }
    return null;
  }

  async function fetchChaptersList() {
    const res = await fetch(`${API_BASE}/books/${currentBook}/chapters?lang=${currentLang}`);
    if (!res.ok) throw new Error('Failed to load chapters');
    return res.json();
  }

  async function fetchChapterContent(chapterId) {
    const cacheKey = `${currentBook}:${currentLang}:${chapterId}`;
    if (chapterCache[cacheKey]) return chapterCache[cacheKey];
    const res = await fetch(`${API_BASE}/books/${currentBook}/chapters/${chapterId}?lang=${currentLang}`);
    if (!res.ok) throw new Error('Failed to load chapter');
    const data = await res.json();
    chapterCache[cacheKey] = data;
    return data;
  }

  /* ───── DOM refs ───── */
  const views = {
    store: document.getElementById('view-store'),
    cover: document.getElementById('view-cover'),
    toc: document.getElementById('view-toc'),
    reader: document.getElementById('view-reader'),
  };
  const progress = document.getElementById('progress');
  const crumb = document.querySelector('#view-reader .crumb');
  const readerArticle = document.querySelector('#view-reader .reader');

  /* ───── view routing ───── */
  function go(name, chapterId, anchorId, restoreOpts) {
    if (name === 'reader') {
      loadChapter(chapterId || chapters[currentChapterIdx]?.id || chapters[0]?.id || 'preface', anchorId, restoreOpts);
    }
    if (name === 'store') {
      // Navigate to root (library) without triggering auto-resume redirect
      window.location.href = '/?library=1';
      return;
    }
    Object.entries(views).forEach(([k, el]) => el.classList.toggle('is-active', k === name));
    document.body.dataset.current = name;
    progress.style.display = (name === 'reader') ? 'block' : 'none';
    if (!anchorId && !restoreOpts?.autoResume) window.scrollTo({ top: 0, behavior: 'instant' });
  }

  async function loadChapter(chapterId, anchorId, restoreOpts) {
    const idx = chapters.findIndex(c => c.id === chapterId);
    if (idx === -1) return;
    currentChapterIdx = idx;
    const ch = chapters[idx];

    // Show loading state
    readerArticle.innerHTML = `<div class="prose"><p class="pullquote">${t('loading')}</p></div>`;

    // Update crumb
    if (crumb) {
      const label = ch.chapter_num && ch.chapter_num.match(/^\d+$/)
        ? (isEnglishUI() ? 'Ch.' + ch.chapter_num.replace(/^0/,'') : '第' + ch.chapter_num.replace(/^0/,'') + '章')
        : ch.title;
      crumb.textContent = label === ch.title ? ch.title : label + ' · ' + ch.title;
    }

    // Highlight TOC
    document.querySelectorAll('.toc-item').forEach(el => el.classList.remove('is-current'));
    const tocItem = document.querySelector(`.toc-item[data-chapter="${chapterId}"]`);
    if (tocItem) tocItem.classList.add('is-current');

    // Fetch content from API
    isRestoringScroll = true;
    try {
      const data = await fetchChapterContent(chapterId);
      renderChapter(data, idx);
      if (restoreOpts?.autoResume) {
        const applyRestore = () => {
          if (anchorId) {
            const targetEl = document.getElementById(anchorId);
            if (targetEl) {
              targetEl.scrollIntoView({ behavior: 'instant', block: 'start' });
              return;
            }
          }
          if (restoreOpts.scrollRatio > 0.01) {
            const h = document.documentElement;
            const max = h.scrollHeight - h.clientHeight;
            if (max > 0) window.scrollTo({ top: Math.round(restoreOpts.scrollRatio * max), behavior: 'instant' });
          } else {
            window.scrollTo({ top: 0, behavior: 'instant' });
          }
        };
        requestAnimationFrame(() => {
          applyRestore();
          // Re-apply once after lazy images settle if user hasn't manually scrolled yet
          let userMoved = false;
          const onFirstMove = () => { userMoved = true; };
          window.addEventListener('wheel', onFirstMove, { once: true, passive: true });
          window.addEventListener('touchstart', onFirstMove, { once: true, passive: true });
          setTimeout(() => {
            if (!userMoved && document.body.dataset.current === 'reader') applyRestore();
            isRestoringScroll = false;
            saveBookmark();
          }, 350);
        });
      } else if (anchorId) {
        requestAnimationFrame(() => {
          const targetEl = document.getElementById(anchorId);
          if (targetEl) targetEl.scrollIntoView({ behavior: 'smooth', block: 'start' });
          else window.scrollTo({ top: 0, behavior: 'instant' });
          isRestoringScroll = false;
          saveBookmark();
        });
      } else {
        window.scrollTo({ top: 0, behavior: 'instant' });
        isRestoringScroll = false;
        saveBookmark();
      }
    } catch (err) {
      isRestoringScroll = false;
      console.error('[LOAD]', err);
      renderChapterPlaceholder(ch, idx);
    }
  }

  function renderChapter(data, idx) {
    const ch = chapters[idx];
    const header = `
      <header class="chapter-header">
        <div class="chapter-eyebrow">${data.part_label || ch.part_label || ''}</div>
        <div class="chapter-num">${ch.chapter_num && ch.chapter_num.match(/^\d+$/) ? 'Chapter ' + ch.chapter_num : ''}</div>
        <h1 class="chapter-title">${data.title || ch.title}</h1>
        <div class="chapter-rule"></div>
      </header>
    `;
    const nav = buildNav(idx);
    let body = data.body_html || `<p>${t('editingMsg')}</p>`;
    // Rewrite relative image paths to absolute so they work on sub-URLs (e.g. /books/fake-god/)
    body = body.replace(/src=(["'])image\//g, 'src=$1/image/');

    readerArticle.innerHTML = header + '<div class="prose">' + body + '<div class="signoff">' + t('signoff') + '</div>' + nav + '</div>';

    // Translate support page elements if this is the support chapter
    if (ch.id === 'support' || ch.id.endsWith('-support')) translateSupportPage();
    if (ch.id === 'af-appendix') initAppendixControls();
  }

  function initAppendixControls() {
    const q = readerArticle.querySelector('#gl-q');
    const tabs = Array.from(readerArticle.querySelectorAll('.gl-tab'));
    const cards = Array.from(readerArticle.querySelectorAll('.gl-card'));
    const grids = Array.from(readerArticle.querySelectorAll('.gl-grid'));
    const secs = Array.from(readerArticle.querySelectorAll('.gl-sec'));
    const cnt = readerArticle.querySelector('#gl-count');
    const empty = readerArticle.querySelector('#gl-empty');
    if (!q || !cards.length) return;
    let activeTab = 'all';
    const total = cards.length;

    function apply() {
      const term = (q.value || '').trim().toLowerCase();
      let shown = 0;
      cards.forEach(c => {
        const okTab = activeTab === 'all' || c.dataset.kind === activeTab;
        const okSearch = !term || (c.dataset.search || '').includes(term);
        const vis = okTab && okSearch;
        c.classList.toggle('hidden', !vis);
        if (vis) shown++;
      });
      grids.forEach(g => {
        const any = g.querySelector('.gl-card:not(.hidden)');
        const prev = g.previousElementSibling;
        g.classList.toggle('hidden', !any);
        if (prev && prev.classList.contains('gl-sub-head')) prev.classList.toggle('hidden', !any);
      });
      secs.forEach(s => {
        const okTab = activeTab === 'all' || s.dataset.kind === activeTab;
        const any = s.querySelector('.gl-card:not(.hidden)');
        s.classList.toggle('hidden', !(okTab && any));
      });
      if (cnt) cnt.textContent = `显示 ${shown} / ${total} 项`;
      if (empty) empty.style.display = shown ? 'none' : 'block';
    }

    tabs.forEach(tab => tab.addEventListener('click', () => {
      activeTab = tab.dataset.tab;
      tabs.forEach(x => x.setAttribute('aria-pressed', x === tab ? 'true' : 'false'));
      apply();
    }));
    q.addEventListener('input', apply);
  }

  function translateSupportPage() {
    const isEn = currentLang === 'en';
    const payBtn = readerArticle.querySelector('.support-pay-btn');
    if (payBtn) payBtn.textContent = isEn ? 'Support This Book' : '支持这本书';
    const noteEl = readerArticle.querySelector('.support-note');
    if (noteEl) noteEl.textContent = isEn ? 'Secure payment via Stripe · No registration needed' : '通过 Stripe 安全支付 · 无需注册';
    const input = readerArticle.querySelector('.support-custom input');
    if (input) input.placeholder = isEn ? 'Thank you for your support' : '谢谢你的鼓励';
    const copyBtn = readerArticle.querySelector('[data-share="copy"]');
    if (copyBtn) {
      const svg = copyBtn.querySelector('svg');
      copyBtn.textContent = '';
      if (svg) copyBtn.appendChild(svg);
      copyBtn.append(isEn ? ' Copy Link' : ' 复制链接');
    }
    // Translate the descriptive paragraphs
    const pullquote = readerArticle.querySelector('.pullquote');
    if (pullquote) pullquote.innerHTML = isEn
      ? 'If this book has moved you,<br/>you can choose to help it reach further.'
      : '如果这本书曾触动你，<br/>你可以选择支持它继续走下去。';
    const supportDivider = readerArticle.querySelector('.support-divider');
    if (supportDivider) {
      const descP = supportDivider.nextElementSibling;
      if (descP && descP.tagName === 'P') {
        descP.innerHTML = isEn
          ? 'If you\'d like to support the author\'s continued writing,<br/>any amount is an encouragement.'
          : '如果你愿意支持作者继续写作，<br/>任何金额都是一份鼓励。';
      }
    }
    const shareIntro = readerArticle.querySelector('.support-share');
    if (shareIntro && shareIntro.previousElementSibling && shareIntro.previousElementSibling.tagName === 'P') {
      shareIntro.previousElementSibling.innerHTML = isEn
        ? 'Share this book with someone you know —<br/><strong>sharing this link is the greatest support.</strong>'
        : '把这本书分享给你认识的人——<br/><strong>转发这个网站链接，就是最大的支持。</strong>';
    }
    // Contact paragraph at the bottom
    const allPs = readerArticle.querySelectorAll('p');
    const lastP = allPs[allPs.length - 1];
    if (lastP && lastP.querySelector('a[href*="wa.me"]') && !lastP.classList.contains('support-note')) {
      lastP.innerHTML = isEn
        ? 'Any questions? Contact the author:<br/><a href="https://wa.me/601121000099" target="_blank" rel="noopener" style="color:var(--accent);text-decoration:underline;text-underline-offset:3px;">WhatsApp 601121000099</a>'
        : '任何疑问，可联系作者：<br/><a href="https://wa.me/601121000099" target="_blank" rel="noopener" style="color:var(--accent);text-decoration:underline;text-underline-offset:3px;">WhatsApp 601121000099</a>';
    }
  }

  function renderChapterPlaceholder(ch, idx) {
    const header = `
      <header class="chapter-header">
        <div class="chapter-eyebrow">${ch.part_label || ''}</div>
        <h1 class="chapter-title">${ch.title || ''}</h1>
        <div class="chapter-rule"></div>
      </header>
    `;
    const nav = buildNav(idx);
    readerArticle.innerHTML = header + `
      <div class="prose">
        <div class="callout"><span class="tag">${t('editing')}</span> ${t('editingMsg')}</div>
        <div class="signoff">${t('signoff')}</div>
        ${nav}
      </div>`;
  }

  function buildNav(idx) {
    const prevCh = idx > 0 ? chapters[idx - 1] : null;
    const nextCh = idx < chapters.length - 1 ? chapters[idx + 1] : null;
    return `
      <nav class="chapter-nav" aria-label="章节导航">
        ${prevCh ? `<a class="prev" data-goto="reader" data-chapter="${prevCh.id}"><div class="nav-label">${t('prevChapter')}</div><div class="nav-title">${prevCh.title}</div></a>` : `<a class="prev disabled"><div class="nav-label">${t('prevChapter')}</div><div class="nav-title">—</div></a>`}
        ${nextCh ? `<a class="next" data-goto="reader" data-chapter="${nextCh.id}"><div class="nav-label">${t('nextChapter')}</div><div class="nav-title">${nextCh.title}</div></a>` : `<a class="next disabled"><div class="nav-label">${t('nextChapter')}</div><div class="nav-title">—</div></a>`}
      </nav>`;
  }


  /* ───── TOC rendering (dynamic from API) ───── */
  function renderToc() {
    const tocList = document.querySelector('#view-toc .toc-body');
    if (!tocList) return;

    // Group chapters by part_group
    const groups = {};
    const groupOrder = [];
    for (const ch of chapters) {
      const g = ch.part_group || 'other';
      if (!groups[g]) { groups[g] = []; groupOrder.push(g); }
      groups[g].push(ch);
    }

    // Part group display names (for fake-god + dynamic fallback from part_label)
    const partNames = {
      zh: { intro: '引', part1: '第一部　我们看见了什么', part2: '第二部　诊断——敌人在哪里', part3: '第三部　连护教学都可能在服务假神', part4a: '第四部（续）　信心的真相', part4b: '第四部　原型——历史已经给过我们答案', bonus: '番外篇', part5: '第五部　呼召——对教牧领袖说的话', final: '终章　建造', backmatter: '后记与附录', appendix: '附录' },
      en: { intro: 'Preface', part1: 'Part I · What We See', part2: 'Part II · Diagnosis', part3: 'Part III · Apologetics & the Fake God', part4a: 'Part IV · The Truth About Faith', part4b: 'Part IV · The Pattern', bonus: 'Bonus', part5: 'Part V · A Call to Leaders', final: 'Final · Building', backmatter: 'Back Matter', appendix: 'Appendix' }
    };
    const pn = partNames[uiLangKey()] || partNames.zh;

    const bmId = getBookmark(currentBook)?.chapterId;
    const bmLabel = isEnglishUI() ? 'Last read' : '上次读到';
    let html = '';
    for (const g of groupOrder) {
      const label = pn[g] || groups[g][0]?.part_label || g;
      html += `<div class="toc-part"><div class="toc-part-head"><span class="toc-part-title">${label}</span></div><ul class="toc-list">`;
      for (const ch of groups[g]) {
        const isBm = ch.id === bmId;
        html += `<li class="toc-item${isBm ? ' is-bookmark' : ''}" data-goto="reader" data-chapter="${ch.id}">
          <div class="toc-row">
            <span class="toc-num">${ch.chapter_num || '·'}</span>
            <span class="toc-name">${ch.title}</span>
            ${isBm ? `<span class="toc-bookmark">${bmLabel}</span>` : ''}
            ${ch.page_num ? `<span class="toc-page">${ch.page_num}</span>` : ''}
          </div>
          ${ch.subtitle ? `<div class="toc-sub">${ch.subtitle}</div>` : ''}
        </li>`;
      }
      html += '</ul></div>';
    }
    tocList.innerHTML = html;
  }

  /* ───── UI language update ───── */
  function updateUILanguage() {
    const coverBackLink = document.querySelector('.cover-back-link');
    if (coverBackLink) coverBackLink.textContent = isEnglishUI() ? '← Library' : '← 书房';

    const coverVolEl = document.querySelector('.cover-head > span');
    if (coverVolEl && t('coverVol')) coverVolEl.textContent = t('coverVol');

    const coverImg = document.querySelector('#view-cover .cover-img');
    if (coverImg) {
      const imgSrc = t('coverImage');
      if (imgSrc) {
        coverImg.src = imgSrc;
        coverImg.style.display = 'block';
      } else {
        coverImg.removeAttribute('src');
        coverImg.style.display = 'none';
      }
    }

    const coverOpen = document.querySelector('.cover-open span:first-child');
    const coverToc = document.querySelector('.cover-toc-link');
    if (coverOpen) coverOpen.textContent = hasCoverBookmark ? t('continueBook') : t('openBook');
    if (coverToc) coverToc.textContent = t('viewToc');

    const coverSub = document.querySelector('.cover-subtitle');
    if (coverSub) coverSub.textContent = t('coverSubtitle');

    const eyebrowEl = document.querySelector('.cover-eyebrow');
    const aud = t('coverAudience');
    if (eyebrowEl && Array.isArray(aud) && aud.length) {
      eyebrowEl.innerHTML = aud.map(s => `<span>${s}</span>`).join('<span class="dot"></span>');
    }

    const titleRows = document.querySelectorAll('.cover-title .row');
    const titleData = t('coverTitle');
    if (titleRows.length >= 3 && titleData) { titleRows[0].innerHTML = titleData[0] || ''; titleRows[1].innerHTML = titleData[1] || ''; titleRows[2].innerHTML = titleData[2] || ''; }

    const coverVerse = document.querySelector('.cover-verse');
    if (coverVerse) {
      const ref = t('coverVerseRef');
      coverVerse.innerHTML = (ref ? `<span class="ref">— ${ref}</span>` : '') + t('coverVerse');
    }

    const coverFoot = document.querySelector('.cover-foot span:first-child');
    if (coverFoot) coverFoot.textContent = t('coverYear');

    const tocCrumb = document.querySelector('#view-toc .crumb');
    if (tocCrumb) tocCrumb.textContent = t('tocCrumb');

    const tocTitle = document.querySelector('.toc-head .title');
    if (tocTitle) tocTitle.textContent = t('tocTitle');

    const drawerTitle = document.querySelector('#drawer h6');
    if (drawerTitle) drawerTitle.textContent = t('settingsTitle');

    const labels = document.querySelectorAll('#drawer .row > .label');
    const labelKeys = ['fontSize', 'lineHeight', 'theme', 'lang'];
    labels.forEach((el, i) => {
      if (!labelKeys[i]) return;
      if (labelKeys[i] === 'lang' && isEditionBook()) el.textContent = '版 本';
      else el.textContent = t(labelKeys[i]);
    });

    const shareBtn = document.getElementById('drawerSupportLink');
    if (shareBtn) shareBtn.lastChild.textContent = ' ' + (isEnglishUI() ? 'Want to support this book?' : '想支持这本书？');

    const shareTitle = document.querySelector('#shareModal h6');
    if (shareTitle) shareTitle.textContent = t('shareTitle');
    const shareBodies = document.querySelectorAll('#shareModal .gate-body');
    if (shareBodies[0]) shareBodies[0].innerHTML = t('shareBody1');
    if (shareBodies[1]) shareBodies[1].innerHTML = t('shareBody2');
    const shareRules = document.querySelectorAll('#shareModal .share-rules li');
    if (shareRules[0]) shareRules[0].innerHTML = t('shareRule1');
    if (shareRules[1]) shareRules[1].innerHTML = t('shareRule2');
    if (shareRules[2]) { shareRules[2].innerHTML = t('shareRule3'); shareRules[2].style.display = t('shareRule3') ? '' : 'none'; }

    document.documentElement.lang = isEnglishUI() ? 'en' : 'zh-Hans';
  }


  /* ───── Event delegation: navigation clicks ───── */
  document.addEventListener('click', (e) => {
    const el = e.target.closest('[data-goto]');
    if (!el) return;
    e.preventDefault();
    const target = el.dataset.goto;
    const chapterId = el.dataset.chapter;
    const anchorId = el.dataset.anchor;
    if (views[target]) go(target, chapterId, anchorId);
  });

  /* ───── Reading progress bar & bookmark auto-save ───── */
  const bar = document.getElementById('progressBar');
  let bmSaveTimer = null;
  function updateProgress() {
    if (document.body.dataset.current !== 'reader') return;
    const h = document.documentElement;
    const max = h.scrollHeight - h.clientHeight;
    const p = max > 0 ? (h.scrollTop / max) * 100 : 0;
    bar.style.width = p + '%';
    clearTimeout(bmSaveTimer);
    bmSaveTimer = setTimeout(saveBookmark, 400);
  }
  document.addEventListener('scroll', updateProgress, { passive: true });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') saveBookmark();
  });
  window.addEventListener('pagehide', saveBookmark);

  /* ───── Settings drawer ───── */
  const drawer = document.getElementById('drawer');
  const scrim = document.getElementById('scrim');
  const btn = document.getElementById('btnSettings');
  function openDrawer() { drawer.classList.add('is-open'); scrim.classList.add('is-open'); drawer.setAttribute('aria-hidden','false'); }
  function closeDrawer() { drawer.classList.remove('is-open'); scrim.classList.remove('is-open'); drawer.setAttribute('aria-hidden','true'); }
  btn.addEventListener('click', openDrawer);
  scrim.addEventListener('click', closeDrawer);

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      if (drawer.classList.contains('is-open')) closeDrawer();
      const shareScrim = document.getElementById('shareScrim');
      if (shareScrim && shareScrim.classList.contains('is-open')) shareScrim.classList.remove('is-open');
    }
  });

  /* ───── Share/copyright modal ───── */
  const shareScrim = document.getElementById('shareScrim');
  const shareClose = document.getElementById('shareClose');
  const shareWaBtn = document.getElementById('shareWaBtn');

  function getBookDisplayTitle() {
    if (bookMeta) return isEnglishUI() ? (bookMeta.title_en || bookMeta.title_zh) : (bookMeta.title_zh || bookMeta.title_en);
    return isEnglishUI() ? 'Are We Serving a Fake God?' : '原来我们都在侍奉假神';
  }

  function openShare() {
    closeDrawer();
    const url = window.location.href;
    const title = getBookDisplayTitle();
    const text = encodeURIComponent(isEnglishUI() ? `I recommend this book: "${title}"\n${url}` : `推荐你读这本书：《${title}》\n${url}`);
    if (shareWaBtn) shareWaBtn.href = 'https://wa.me/?text=' + text;
    setTimeout(() => { if (shareScrim) shareScrim.classList.add('is-open'); }, 200);
  }
  function closeShare() { if (shareScrim) shareScrim.classList.remove('is-open'); }
  if (shareClose) shareClose.addEventListener('click', closeShare);
  if (shareScrim) shareScrim.addEventListener('click', (e) => { if (e.target === shareScrim) closeShare(); });

  /* ───── Font size ───── */
  const segFont = document.getElementById('segFont');
  if (segFont) segFont.addEventListener('click', (e) => {
    const b = e.target.closest('button'); if (!b) return;
    userPickedFontSize = true;
    const btns = Array.from(segFont.querySelectorAll('button'));
    btns.forEach(x => x.classList.remove('is-on'));
    b.classList.add('is-on');
    lsSet('ebook-fs-idx', String(btns.indexOf(b)));
    document.documentElement.style.setProperty('--reader-fs', b.dataset.fs + 'px');
  });

  /* ───── Line height ───── */
  const segLine = document.getElementById('segLine');
  if (segLine) segLine.addEventListener('click', (e) => {
    const b = e.target.closest('button'); if (!b) return;
    segLine.querySelectorAll('button').forEach(x => x.classList.remove('is-on'));
    b.classList.add('is-on');
    lsSet('ebook-lh', b.dataset.lh);
    document.documentElement.style.setProperty('--reader-lh', b.dataset.lh);
  });

  /* ───── Theme ───── */
  const segTheme = document.getElementById('segTheme');
  function applyTheme(theme) {
    if (theme === 'night') document.documentElement.setAttribute('data-theme', 'night');
    else if (theme === 'day') document.documentElement.setAttribute('data-theme', 'day');
    else document.documentElement.removeAttribute('data-theme');
    if (segTheme) {
      segTheme.querySelectorAll('button').forEach(x => x.classList.toggle('is-on', x.dataset.theme === theme));
    }
  }
  if (segTheme) segTheme.addEventListener('click', (e) => {
    const b = e.target.closest('button'); if (!b) return;
    const theme = b.dataset.theme;
    lsSet('ebook-theme', theme);
    applyTheme(theme);
  });

  function restoreReaderSettings() {
    const savedTheme = lsGet('ebook-theme');
    if (savedTheme) applyTheme(savedTheme);
    const savedLh = lsGet('ebook-lh');
    if (savedLh && segLine) {
      const btn = segLine.querySelector(`button[data-lh="${savedLh}"]`);
      if (btn) {
        segLine.querySelectorAll('button').forEach(x => x.classList.remove('is-on'));
        btn.classList.add('is-on');
        document.documentElement.style.setProperty('--reader-lh', savedLh);
      }
    }
    const savedFsIdx = lsGet('ebook-fs-idx');
    if (savedFsIdx !== null && segFont) {
      const btns = segFont.querySelectorAll('button');
      const idx = parseInt(savedFsIdx, 10);
      if (btns[idx]) {
        userPickedFontSize = true;
        btns.forEach(x => x.classList.remove('is-on'));
        btns[idx].classList.add('is-on');
      }
    }
  }
  restoreReaderSettings();

  /* ───── Language / Edition variant toggle ───── */
  const segLang = document.getElementById('segLang');
  const coverLangSwap = document.getElementById('coverLangSwap');
  const readerVariantSwap = document.getElementById('readerVariantSwap');
  const fontSizes = { zh: [15, 17, 19, 22], 'zh-easy': [17, 19, 21, 24], en: [16, 18, 20, 23] };

  function updateFontButtons() {
    if (!segFont) return;
    const sizes = fontSizes[currentLang] || fontSizes.zh;
    const buttons = segFont.querySelectorAll('button');
    buttons.forEach((btn, i) => { if (sizes[i]) btn.dataset.fs = sizes[i]; });
    if (!userPickedFontSize && currentLang === 'zh-easy' && buttons[2]) {
      buttons.forEach(x => x.classList.remove('is-on'));
      buttons[2].classList.add('is-on');
    } else if (!userPickedFontSize && currentLang === 'zh' && buttons[1]) {
      buttons.forEach(x => x.classList.remove('is-on'));
      buttons[1].classList.add('is-on');
    }
    const activeBtn = segFont.querySelector('button.is-on');
    if (activeBtn) document.documentElement.style.setProperty('--reader-fs', activeBtn.dataset.fs + 'px');
  }

  function renderVariantControls() {
    // 1. Cover swap pill (supports 2+ variants cleanly)
    if (coverLangSwap) {
      coverLangSwap.innerHTML = bookVariants.map((v, i) =>
        `${i > 0 ? '<span class="lang-divider">|</span>' : ''}<span class="lang-opt" data-variant="${v.code}" data-active="${v.code === currentLang ? 'true' : 'false'}">${v.label}</span>`
      ).join('');
    }
    // 2. Reader topbar pill (prominent 原版 | 简易版 or 中 | EN)
    if (readerVariantSwap) {
      if (bookVariants.length > 1) {
        readerVariantSwap.style.display = 'inline-flex';
        readerVariantSwap.innerHTML = bookVariants.map(v =>
          `<button type="button" data-variant="${v.code}" class="${v.code === currentLang ? 'is-on' : ''}">${v.label}</button>`
        ).join('');
      } else {
        readerVariantSwap.style.display = 'none';
      }
    }
    // 3. Settings drawer segmented control
    if (segLang) {
      segLang.innerHTML = bookVariants.map(v =>
        `<button data-lang="${v.code}" class="${v.code === currentLang ? 'is-on' : ''}">${v.longLabel || v.label}</button>`
      ).join('');
    }
  }

  async function switchLanguage(lang) {
    if (!bookVariants.some(v => v.code === lang)) lang = bookVariants[0].code;
    const prevChapterId = chapters[currentChapterIdx]?.id;
    currentLang = lang;
    if (currentBook) localStorage.setItem('ebook-variant-' + currentBook, currentLang);
    if (!currentBook || currentBook === 'fake-god') localStorage.setItem('ebook-lang', currentLang);
    document.body.dataset.variant = currentLang;
    chapterCache = {}; // clear cache on language/edition switch
    try {
      chapters = await fetchChaptersList();
      renderToc();
    } catch (e) { console.error('[LANG SWITCH]', e); }
    renderVariantControls();
    updateUILanguage();
    updateFontButtons();
    if (document.body.dataset.current === 'reader') {
      const targetId = chapters.some(c => c.id === prevChapterId) ? prevChapterId : chapters[0]?.id;
      if (targetId) loadChapter(targetId);
    }
  }

  if (segLang) {
    segLang.addEventListener('click', (e) => {
      const b = e.target.closest('button'); if (!b) return;
      switchLanguage(b.dataset.lang);
    });
  }

  if (readerVariantSwap) {
    readerVariantSwap.addEventListener('click', (e) => {
      const b = e.target.closest('button[data-variant]'); if (!b) return;
      if (b.dataset.variant !== currentLang) switchLanguage(b.dataset.variant);
    });
  }

  if (coverLangSwap) {
    coverLangSwap.addEventListener('click', (e) => {
      const opt = e.target.closest('[data-variant]');
      if (opt && opt.dataset.variant) {
        if (opt.dataset.variant !== currentLang) switchLanguage(opt.dataset.variant);
        return;
      }
      const curIdx = bookVariants.findIndex(v => v.code === currentLang);
      const next = bookVariants[(curIdx + 1) % bookVariants.length];
      if (next) switchLanguage(next.code);
    });
  }


  /* ───── Keyboard navigation ───── */
  document.addEventListener('keydown', (e) => {
    if (document.body.dataset.current !== 'reader') return;
    if (e.key === 'ArrowLeft' && currentChapterIdx > 0) {
      go('reader', chapters[currentChapterIdx - 1].id);
    } else if (e.key === 'ArrowRight' && currentChapterIdx < chapters.length - 1) {
      go('reader', chapters[currentChapterIdx + 1].id);
    }
  });

  /* ───── Scripture scroll reveal ───── */
  const verseObserver = new IntersectionObserver((entries) => {
    entries.forEach(entry => { if (entry.isIntersecting) entry.target.classList.add('is-visible'); });
  }, { threshold: 0.12, rootMargin: '0px 0px -40px 0px' });

  function observeVerses() {
    document.querySelectorAll('blockquote.verse:not(.is-visible)').forEach(el => verseObserver.observe(el));
  }
  if (readerArticle) {
    new MutationObserver(() => setTimeout(observeVerses, 30)).observe(readerArticle, { childList: true, subtree: true });
  }
  observeVerses();

  /* ───── Support page: sharing ───── */
  const SITE_URL = window.location.origin + window.location.pathname;
  document.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-share]');
    if (!btn) return;
    e.preventDefault();
    const type = btn.dataset.share;
    const title = getBookDisplayTitle();
    const text = isEnglishUI() ? `I recommend this book: "${title}"\n` : `推荐你读这本书：《${title}》\n`;
    const url = SITE_URL;
    if (type === 'whatsapp') window.open('https://wa.me/?text=' + encodeURIComponent(text + url), '_blank');
    else if (type === 'telegram') window.open('https://t.me/share/url?url=' + encodeURIComponent(url) + '&text=' + encodeURIComponent(text), '_blank');
    else if (type === 'copy') {
      navigator.clipboard.writeText(url).then(() => {
        btn.textContent = isEnglishUI() ? '✓ Copied' : '✓ 已复制';
        setTimeout(() => { btn.innerHTML = '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="9" y="9" width="13" height="13" rx="2" ry="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg> ' + (isEnglishUI() ? 'Copy Link' : '复制链接'); }, 2000);
      });
    }
  });

  /* ───── Support form: currency ───── */
  document.addEventListener('click', (e) => {
    const curBtn = e.target.closest('.support-cur-btn');
    if (curBtn) { curBtn.closest('.support-currency').querySelectorAll('.support-cur-btn').forEach(b => b.classList.remove('is-on')); curBtn.classList.add('is-on'); return; }
  });

  /* ───── Stripe checkout ───── */
  document.addEventListener('click', async (e) => {
    const payBtn = e.target.closest('.support-pay-btn');
    if (!payBtn) return;
    e.preventDefault();
    const form = payBtn.closest('.support-form');
    const input = form.querySelector('input[type="number"]');
    const curBtn = form.querySelector('.support-cur-btn.is-on');
    const amount = parseInt(input.value, 10);
    const currency = curBtn ? curBtn.dataset.cur : 'myr';
    const minAmount = currency === 'myr' ? 2 : 1;
    if (!amount || amount < minAmount) {
      input.style.borderColor = 'var(--accent)';
      payBtn.textContent = currency === 'myr' ? '很抱歉，Stripe Payment 最低支持 RM2 付款' : 'Sorry, minimum payment is $1 USD';
      payBtn.style.fontSize = '13px';
      setTimeout(() => { payBtn.textContent = isEnglishUI() ? 'Support This Book' : '支持这本书'; payBtn.style.fontSize = ''; }, 4000);
      return;
    }
    payBtn.disabled = true; payBtn.textContent = '...';
    try {
      const res = await fetch('/api/checkout', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ amount: amount * 100, currency, book_id: currentBook || 'fake-god' }) });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
      if (data.url) window.location.href = data.url;
      else throw new Error(data.error || 'No checkout URL returned');
    } catch (err) {
      console.error('[Checkout]', err);
      payBtn.textContent = isEnglishUI() ? 'Error — try again' : '出错了，请重试';
      payBtn.disabled = false;
      setTimeout(() => { payBtn.textContent = isEnglishUI() ? 'Support This Book' : '支持这本书'; }, 4000);
    }
  });

  /* ───── Drawer support link ───── */
  const drawerSupportLink = document.getElementById('drawerSupportLink');
  if (drawerSupportLink) {
    drawerSupportLink.addEventListener('click', (e) => {
      e.preventDefault(); closeDrawer();
      const supCh = chapters.find(c => c.id === 'support' || c.id.endsWith('-support'));
      setTimeout(() => go('reader', supCh ? supCh.id : 'support'), 200);
    });
  }

  /* ───── Init: store view or book view ───── */
  async function init() {
    if (currentBook === null) {
      // Root URL → store view
      await initStore();
    } else {
      // /books/:slug/ → book reader
      await initBook();
    }
  }

  async function initStore() {
    const params = new URLSearchParams(window.location.search);
    const isLibraryExplicit = params.get('library') === '1';
    const isPaymentReturn = params.has('thanks') || params.has('cancelled');
    const isFromBook = document.referrer && document.referrer.startsWith(window.location.origin + '/books/');

    if (isLibraryExplicit) {
      window.history.replaceState({}, '', '/');
    }

    // Load books list first so we only auto-redirect to a published book
    try {
      const res = await fetch(`${API_BASE}/books`);
      if (res.ok) storeBooks = await res.json();
    } catch (e) { /* renderStore handles fallback */ }

    if (!isLibraryExplicit && !isPaymentReturn && !isFromBook) {
      const last = getLastRead();
      if (last && last.slug && storeBooks.some(b => b.slug === last.slug || b.id === last.bookId)) {
        window.location.replace('/books/' + encodeURIComponent(last.slug) + '/');
        return;
      }
    }

    // Show store view
    Object.entries(views).forEach(([k, el]) => el.classList.toggle('is-active', k === 'store'));
    document.body.dataset.current = 'store';

    // Store language swap
    const storeLangSwap = document.getElementById('storeLangSwap');
    if (storeLangSwap) {
      storeLangSwap.addEventListener('click', () => {
        currentLang = currentLang === 'zh' ? 'en' : 'zh';
        localStorage.setItem('ebook-lang', currentLang);
        updateStoreLangSwap(storeLangSwap);
        renderStore();
      });
      updateStoreLangSwap(storeLangSwap);
    }

    renderStore();
  }

  function updateStoreLangSwap(btn) {
    if (!btn) return;
    btn.querySelector('.lang-zh').dataset.active = currentLang === 'zh' ? 'true' : 'false';
    btn.querySelector('.lang-en').dataset.active = currentLang === 'en' ? 'true' : 'false';
  }

  let storeBooks = [];
  async function renderStore() {
    const grid = document.getElementById('storeGrid');
    const title = document.getElementById('storeTitle');
    const subtitle = document.getElementById('storeSubtitle');
    if (title) title.textContent = t('storeTitle');
    if (subtitle) subtitle.textContent = t('storeSubtitle');

    try {
      if (!storeBooks.length) {
        const res = await fetch(`${API_BASE}/books`);
        if (res.ok) storeBooks = await res.json();
      }

      if (!storeBooks.length) {
        grid.innerHTML = `<p class="store-loading">${t('storeLoading')}</p>`;
        return;
      }

      grid.innerHTML = storeBooks.map(book => {
        const isZh = !isEnglishUI();
        const bookTitle = isZh ? book.title_zh : book.title_en;
        const verse = isZh ? book.cover_verse_zh : book.cover_verse_en;
        const verseRef = book.cover_verse_ref || '';
        const accentWord = isZh ? (book.accent_word_zh || '') : (book.accent_word_en || '');
        const titleRows = splitTitle(bookTitle, accentWord);
        const coverImg = book.cover_image || (book.id === 'fake-god' ? '/image/golden_calf.png' : '');
        const eyebrowRaw = isZh ? (book.eyebrow_zh || '写给教牧|传道人|教会领袖') : (book.eyebrow_en || 'For pastors|preachers|church leaders');
        const eyebrowParts = eyebrowRaw.split('|').map(s => s.trim()).filter(Boolean);
        const subtitle = isZh ? (book.subtitle_zh || '') : (book.subtitle_en || '');
        const bm = getBookmark(book.slug) || getBookmark(book.id);
        const ctaLabel = bm ? t('storeContinue') : t('storeOpen');
        const bmHtml = bm && bm.chapterTitle
          ? `<div class="book-card-bookmark">${isZh ? '上次读到：' : 'Last read: '}${bm.chapterTitle}</div>`
          : '';
        return `
          <a class="book-card" href="/books/${book.slug}/">
            ${coverImg ? `<img class="book-card-img" src="${coverImg}" alt="" />` : ''}
            ${eyebrowParts.length ? `<div class="book-card-eyebrow">${eyebrowParts.map(p => `<span>${p}</span>`).join('<span class="dot"></span>')}</div>` : ''}
            <div class="book-card-title">
              <span class="row">${titleRows[0] || ''}</span>
              <span class="row">${titleRows[1] || ''}</span>
              <span class="row">${titleRows[2] || ''}</span>
            </div>
            <div class="book-card-rule"></div>
            ${subtitle ? `<p class="book-card-subtitle">${subtitle}</p>` : ''}
            <blockquote class="book-card-verse">
              ${verseRef ? `<span class="ref">— ${verseRef}</span>` : ''}${verse || ''}
            </blockquote>
            ${bmHtml}
            <div class="book-card-cta">
              <span>${ctaLabel}</span>
              <span class="arrow">→</span>
            </div>
          </a>
        `;
      }).join('');
    } catch (err) {
      console.error('[STORE]', err);
      grid.innerHTML = `<p class="store-loading">${t('storeLoading')}</p>`;
    }
  }

  async function initBook() {
    // Show cover, hide store
    Object.entries(views).forEach(([k, el]) => el.classList.toggle('is-active', k === 'cover'));
    document.body.dataset.current = 'cover';

    try {
      // Load book metadata
      bookMeta = await fetchBookMeta();
      if (bookMeta) applyBookMeta(bookMeta);

      // Resolve saved variant for this specific book
      const savedVariant = localStorage.getItem('ebook-variant-' + currentBook)
        || (currentBook === 'fake-god' ? localStorage.getItem('ebook-lang') : null);
      if (savedVariant && bookVariants.some(v => v.code === savedVariant)) {
        currentLang = savedVariant;
      } else {
        currentLang = bookVariants[0]?.code || 'zh';
      }
      document.body.dataset.book = bookMeta?.id || currentBook;
      document.body.dataset.variant = currentLang;

      chapters = await fetchChaptersList();
      const bm = getBookmark(currentBook) || getBookmark(bookMeta?.id);
      const bmCh = bm ? chapters.find(c => c.id === bm.chapterId) : null;
      hasCoverBookmark = !!bmCh;

      const coverOpenBtn = document.querySelector('.cover-open');
      if (coverOpenBtn && chapters.length > 0) {
        coverOpenBtn.dataset.chapter = bmCh ? bmCh.id : chapters[0].id;
      }

      renderVariantControls();
      renderToc();
      updateUILanguage();
      updateFontButtons();

      // Auto-resume last read chapter & scroll position unless user asked for cover or returned from Stripe
      const params = new URLSearchParams(window.location.search);
      const skipAutoResume = params.get('cover') === '1' || params.has('thanks') || params.has('cancelled');
      if (bmCh && !skipAutoResume) {
        go('reader', bmCh.id, bm.anchorId || null, { autoResume: true, scrollRatio: bm.scrollRatio || 0 });
        showResumeToast(isEnglishUI() ? `Resumed: ${bmCh.title}` : `已回到上次阅读：${bmCh.title}`);
      }
    } catch (err) {
      console.error('[INIT] Failed to load chapters from API:', err);
      // Fallback: show error in TOC area
      const tocBody = document.querySelector('#view-toc .toc-body');
      if (tocBody) tocBody.innerHTML = '<p style="padding:2rem;color:var(--accent);">无法加载内容。请稍后再试。</p>';
    }
  }

  /* ───── Apply book metadata to cover ───── */
  function applyBookMeta(meta) {
    bookVariants = parseVariants(meta);
    if (meta.title_zh) i18n.zh.coverTitle = splitTitle(meta.title_zh, meta.accent_word_zh);
    if (meta.title_en) i18n.en.coverTitle = splitTitle(meta.title_en, meta.accent_word_en);
    if (meta.author_zh) i18n.zh.coverAuthor = meta.author_zh;
    if (meta.author_en) i18n.en.coverAuthor = meta.author_en;
    if (meta.subtitle_zh) i18n.zh.coverSubtitle = meta.subtitle_zh;
    if (meta.subtitle_en) i18n.en.coverSubtitle = meta.subtitle_en;
    if (meta.eyebrow_zh) i18n.zh.coverAudience = meta.eyebrow_zh.split('|').map(s => s.trim()).filter(Boolean);
    if (meta.eyebrow_en) i18n.en.coverAudience = meta.eyebrow_en.split('|').map(s => s.trim()).filter(Boolean);
    if (meta.cover_verse_zh) i18n.zh.coverVerse = meta.cover_verse_zh;
    if (meta.cover_verse_en) i18n.en.coverVerse = meta.cover_verse_en;
    if (meta.cover_verse_ref !== undefined) {
      i18n.zh.coverVerseRef = meta.cover_verse_ref || '';
      i18n.en.coverVerseRef = meta.cover_verse_ref || '';
    }
    if (meta.cover_image !== undefined) {
      i18n.zh.coverImage = meta.cover_image || '';
      i18n.en.coverImage = meta.cover_image || '';
    }
    if (meta.volume_label) {
      i18n.zh.coverVol = meta.volume_label;
      i18n.en.coverVol = meta.volume_label;
    }
    if (meta.edition_year_zh) i18n.zh.coverYear = meta.edition_year_zh;
    if (meta.edition_year_en) i18n.en.coverYear = meta.edition_year_en;
    document.title = isEnglishUI() ? (meta.title_en || meta.title_zh) : (meta.title_zh || meta.title_en);
  }

  function splitTitle(title, accentWord) {
    // Split a title into up to 3 rows for cover display
    const isCJK = /[\u4e00-\u9fff]/.test(title);

    let rows;
    if (isCJK) {
      const len = title.length;
      if (len <= 6) { rows = [title, '', '']; }
      else if (len <= 12) {
        const mid = Math.ceil(len / 2);
        rows = [title.slice(0, mid), title.slice(mid), ''];
      } else {
        const third = Math.ceil(len / 3);
        rows = [title.slice(0, third), title.slice(third, third * 2), title.slice(third * 2)];
      }
    } else {
      const words = title.split(' ');
      if (words.length <= 2) { rows = [title, '', '']; }
      else {
        const n = words.length;
        const size1 = Math.ceil(n / 3);
        const size2 = Math.ceil((n - size1) / 2);
        rows = [
          words.slice(0, size1).join(' '),
          words.slice(size1, size1 + size2).join(' '),
          words.slice(size1 + size2).join(' ')
        ];
      }
    }

    const accentWords = [accentWord, '侍奉', 'Serving', 'serving'].filter(Boolean);
    for (const w of accentWords) {
      for (let i = 0; i < rows.length; i++) {
        const idx = rows[i].indexOf(w);
        if (idx !== -1) {
          rows[i] = rows[i].slice(0, idx) + '<span class="accent">' + w + '</span>' + rows[i].slice(idx + w.length);
          break;
        }
      }
      if (rows.some(r => r.includes('class="accent"'))) break;
    }
    return rows;
  }

  /* ───── Payment receipt & status engine ───── */
  function handlePaymentReturn() {
    const params = new URLSearchParams(window.location.search);
    const thanks = params.get('thanks');
    const sessionId = params.get('session_id');
    const cancelled = params.get('cancelled');

    // Clean URL without reload
    if (thanks || cancelled || sessionId) {
      const cleanUrl = window.location.origin + window.location.pathname;
      window.history.replaceState({}, '', cleanUrl);
    }

    if (cancelled === '1') {
      // User cancelled — do nothing special, just stay on cover
      return;
    }

    if (thanks === '1') {
      showReceipt(sessionId);
    }
  }

  async function showReceipt(sessionId) {
    const scrim = document.getElementById('receiptScrim');
    const isEn = currentLang === 'en';

    // Set language for receipt
    updateReceiptLanguage(isEn);

    // Show the receipt overlay immediately
    setTimeout(() => scrim.classList.add('is-open'), 50);

    // If we have a session ID, fetch real payment data
    if (sessionId) {
      await fetchPaymentStatus(sessionId, isEn);
    } else {
      // No session ID — show generic success
      setReceiptGeneric(isEn);
    }
  }

  function updateReceiptLanguage(isEn) {
    const $ = (id) => document.getElementById(id);
    $('receiptTitle').textContent = isEn ? 'Thank You for Your Support' : '感谢你的支持';
    $('receiptSubtitle').textContent = isEn ? 'Your payment was successful' : '你的付款已成功';
    $('receiptKeyStatus').textContent = isEn ? 'STATUS' : '状态';
    $('receiptKeyAmount').textContent = isEn ? 'AMOUNT' : '金额';
    $('receiptKeyDate').textContent = isEn ? 'DATE' : '日期';
    $('receiptKeyRef').textContent = isEn ? 'REFERENCE' : '参考号';
    $('receiptMsg1').textContent = isEn ? 'May God remember your generosity.' : '愿神纪念你的慷慨。';
    $('receiptMsg2').textContent = isEn ? 'May this book bless many more.' : '愿这本书能祝福更多人。';
    $('receiptContinueBtn').textContent = isEn ? 'CONTINUE READING' : '继续阅读';
    const dlBtn = $('receiptDownloadBtn');
    if (dlBtn) dlBtn.querySelector('span').textContent = isEn ? 'Download Receipt PDF' : '下载收据 PDF';
  }

  async function fetchPaymentStatus(sessionId, isEn, retryCount) {
    retryCount = retryCount || 0;
    const maxRetries = 3;
    const $ = (id) => document.getElementById(id);

    try {
      const res = await fetch(`/api/payment-status/${sessionId}`);
      const data = await res.json();

      if (!res.ok) {
        showReceiptError(isEn, data.status || 'error');
        return;
      }

      // Update receipt with real data
      const statusEl = $('receiptValStatus');
      const statusLabels = {
        completed: isEn ? 'Completed' : '已完成',
        pending: isEn ? 'Processing' : '处理中',
        expired: isEn ? 'Expired' : '已过期',
      };

      statusEl.innerHTML = '<span class="receipt-dot"></span> ' + (statusLabels[data.status] || data.status);
      statusEl.className = 'receipt-val receipt-status';
      if (data.status === 'pending') statusEl.classList.add('is-pending');
      if (data.status === 'expired') statusEl.classList.add('is-failed');

      // Amount
      const currencySymbols = { myr: 'RM', usd: 'USD ' };
      const symbol = currencySymbols[data.currency] || data.currency.toUpperCase() + ' ';
      $('receiptValAmount').textContent = symbol + (data.amount_cents / 100).toFixed(2);

      // Date
      const date = new Date(data.completed_at || data.created_at);
      $('receiptValDate').textContent = date.toLocaleDateString(isEn ? 'en-US' : 'zh-CN', {
        year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit'
      });

      // Reference
      $('receiptValRef').textContent = sessionId.slice(0, 20) + '…';

      // Mode badge
      if (data.mode === 'demo') {
        $('receiptRowMode').style.display = 'flex';
        $('receiptValMode').textContent = 'DEMO / TEST';
      }

      // If pending, auto-retry after delay
      if (data.status === 'pending' && retryCount < maxRetries) {
        $('receiptSubtitle').textContent = isEn ? 'Verifying payment…' : '正在确认付款…';
        setTimeout(() => fetchPaymentStatus(sessionId, isEn, retryCount + 1), 3000);
      } else if (data.status === 'pending' && retryCount >= maxRetries) {
        // Still pending after retries — show pending message
        $('receiptSubtitle').textContent = isEn
          ? 'Payment is being processed. It may take a moment.'
          : '付款正在处理中，可能需要一些时间。';
      }

    } catch (err) {
      console.error('[RECEIPT]', err);
      // Network error — show generic success (payment likely went through)
      if (retryCount < maxRetries) {
        setTimeout(() => fetchPaymentStatus(sessionId, isEn, retryCount + 1), 2000);
      } else {
        setReceiptGeneric(isEn);
      }
    }
  }

  function setReceiptGeneric(isEn) {
    const $ = (id) => document.getElementById(id);
    $('receiptValStatus').innerHTML = '<span class="receipt-dot"></span> ' + (isEn ? 'Received' : '已收到');
    $('receiptValAmount').textContent = '—';
    $('receiptValDate').textContent = new Date().toLocaleDateString(isEn ? 'en-US' : 'zh-CN', {
      year: 'numeric', month: 'short', day: 'numeric'
    });
    $('receiptValRef').textContent = '—';
  }

  function showReceiptError(isEn, status) {
    const $ = (id) => document.getElementById(id);
    // Hide normal body, show error
    document.querySelector('.receipt-header').style.display = 'none';
    document.querySelector('.receipt-body').style.display = 'none';
    document.querySelector('.receipt-message').style.display = 'none';
    document.querySelector('.receipt-footer').style.display = 'none';
    $('receiptError').style.display = 'block';

    if (status === 'expired') {
      $('receiptErrorTitle').textContent = isEn ? 'Payment Expired' : '付款已过期';
      $('receiptErrorMsg').textContent = isEn
        ? 'This payment session has expired. Please try again if you wish to support.'
        : '此付款已过期。如果你仍想支持，请重新操作。';
    } else if (status === 'not_found') {
      $('receiptErrorTitle').textContent = isEn ? 'Payment Not Found' : '找不到付款记录';
      $('receiptErrorMsg').textContent = isEn
        ? 'We could not find this payment. If you believe this is an error, please contact us.'
        : '找不到此付款记录。如果你认为这是错误，请联系我们。';
    } else {
      $('receiptErrorTitle').textContent = isEn ? 'Processing' : '处理中';
      $('receiptErrorMsg').textContent = isEn
        ? 'Your payment is being processed. Please refresh in a moment.'
        : '你的付款正在处理中，请稍后刷新。';
    }

    $('receiptRetryBtn').textContent = isEn ? 'Refresh Status' : '刷新状态';
  }

  // Receipt close & continue
  const receiptScrim = document.getElementById('receiptScrim');
  const receiptClose = document.getElementById('receiptClose');
  const receiptContinueBtn = document.getElementById('receiptContinueBtn');
  const receiptRetryBtn = document.getElementById('receiptRetryBtn');
  const receiptDownloadBtn = document.getElementById('receiptDownloadBtn');

  function closeReceipt() {
    receiptScrim.classList.remove('is-open');
  }

  function downloadReceiptPDF() {
    const $ = (id) => document.getElementById(id);
    const isEn = currentLang === 'en';
    const title = $('receiptTitle').textContent;
    const status = $('receiptValStatus').textContent.trim();
    const amount = $('receiptValAmount').textContent;
    const date = $('receiptValDate').textContent;
    const ref = $('receiptValRef').textContent;
    const mode = $('receiptRowMode').style.display !== 'none' ? $('receiptValMode').textContent : '';

    const html = `<!DOCTYPE html>
<html lang="${isEn ? 'en' : 'zh-Hans'}">
<head>
<meta charset="utf-8"/>
<title>${isEn ? 'Payment Receipt' : '付款收据'}</title>
<style>
@import url('https://fonts.googleapis.com/css2?family=Noto+Serif+SC:wght@300;400;500;600&family=Cormorant+Garamond:ital,wght@0,400;0,500;0,600;1,400&display=swap');
* { margin:0; padding:0; box-sizing:border-box; }
body { font-family: "Noto Serif SC","Cormorant Garamond",serif; background:#f4efe6; color:#1c1915; min-height:100vh; display:flex; align-items:center; justify-content:center; padding:40px 20px; }
.receipt { background:#fff; border:1px solid #c8bfac; border-radius:12px; max-width:420px; width:100%; padding:48px 40px; box-shadow:0 8px 40px rgba(0,0,0,0.08); position:relative; }
.receipt::before { content:""; position:absolute; top:0; left:50%; transform:translateX(-50%); width:60px; height:3px; background:#7a1f1f; border-radius:0 0 3px 3px; }
.header { text-align:center; margin-bottom:28px; }
.logo { font-family:"Cormorant Garamond",serif; font-size:11px; letter-spacing:0.5em; color:#6e6557; text-transform:uppercase; margin-bottom:16px; }
.title { font-size:20px; font-weight:500; letter-spacing:0.06em; margin-bottom:6px; }
.subtitle { font-size:13px; color:#6e6557; letter-spacing:0.04em; }
.divider { width:100%; height:1px; background:repeating-linear-gradient(90deg,#c8bfac 0 4px,transparent 4px 8px); margin:20px 0; }
.row { display:flex; justify-content:space-between; align-items:center; padding:10px 0; }
.key { font-family:"Noto Sans SC",sans-serif; font-size:10px; letter-spacing:0.25em; color:#6e6557; text-transform:uppercase; }
.val { font-size:14px; color:#1c1915; letter-spacing:0.02em; }
.val.amount { font-family:"Cormorant Garamond",serif; font-size:20px; font-weight:500; }
.val.status { color:#2d8a4e; font-weight:500; }
.val.ref { font-family:"Cormorant Garamond",serif; font-size:11px; color:#6e6557; font-style:italic; }
.mode-badge { font-family:"Noto Sans SC",sans-serif; font-size:9px; letter-spacing:0.2em; padding:2px 8px; border:1px solid #8c6a2b; border-radius:3px; color:#8c6a2b; text-transform:uppercase; }
.message { text-align:center; margin:24px 0; font-style:italic; font-size:14px; line-height:1.9; color:#3a342c; }
.footer { text-align:center; padding-top:16px; border-top:1px solid #c8bfac; }
.author { font-family:"Noto Sans SC",sans-serif; font-size:11px; letter-spacing:0.12em; color:#6e6557; margin-bottom:8px; }
.book { font-size:12px; color:#7a1f1f; letter-spacing:0.06em; }
.stamp { position:absolute; top:32px; right:32px; width:48px; height:48px; border:2px solid #2d8a4e; border-radius:50%; display:flex; align-items:center; justify-content:center; opacity:0.6; transform:rotate(-12deg); }
.stamp span { font-family:"Noto Sans SC",sans-serif; font-size:8px; letter-spacing:0.15em; color:#2d8a4e; text-transform:uppercase; font-weight:700; }
@media print { body { background:#fff; padding:0; } .receipt { box-shadow:none; border:none; max-width:100%; } }
</style>
</head>
<body>
<div class="receipt">
  <div class="stamp"><span>${isEn ? 'PAID' : '已付'}</span></div>
  <div class="header">
    <div class="logo">${isEn ? 'Payment Receipt' : '付 款 收 据'}</div>
    <div class="title">${title}</div>
    <div class="subtitle">${isEn ? 'Your payment was successful' : '你的付款已成功'}</div>
  </div>
  <div class="divider"></div>
  <div class="row"><span class="key">${isEn ? 'STATUS' : '状态'}</span><span class="val status">${status}</span></div>
  <div class="row"><span class="key">${isEn ? 'AMOUNT' : '金额'}</span><span class="val amount">${amount}</span></div>
  <div class="row"><span class="key">${isEn ? 'DATE' : '日期'}</span><span class="val">${date}</span></div>
  <div class="row"><span class="key">${isEn ? 'REFERENCE' : '参考号'}</span><span class="val ref">${ref}</span></div>
  ${mode ? `<div class="row"><span class="key">${isEn ? 'MODE' : '模式'}</span><span class="mode-badge">${mode}</span></div>` : ''}
  <div class="divider"></div>
  <div class="message">
    <p>${isEn ? 'May God remember your generosity.' : '愿神纪念你的慷慨。'}</p>
    <p>${isEn ? 'May this book bless many more.' : '愿这本书能祝福更多人。'}</p>
  </div>
  <div class="footer">
    <div class="author">— 颜志鸿 · Gan Zhi Hong</div>
    <div class="book">《${getBookDisplayTitle()}》</div>
  </div>
</div>
</body>
</html>`;

    const blob = new Blob([html], { type: 'text/html' });
    const url = URL.createObjectURL(blob);
    const win = window.open(url, '_blank');
    if (win) {
      win.onload = () => {
        setTimeout(() => { win.print(); URL.revokeObjectURL(url); }, 300);
      };
    } else {
      // Fallback: download as HTML file
      const a = document.createElement('a');
      a.href = url;
      a.download = isEn ? 'payment-receipt.html' : '付款收据.html';
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    }
  }

  if (receiptClose) receiptClose.addEventListener('click', closeReceipt);
  if (receiptContinueBtn) receiptContinueBtn.addEventListener('click', closeReceipt);
  if (receiptDownloadBtn) receiptDownloadBtn.addEventListener('click', downloadReceiptPDF);
  if (receiptScrim) receiptScrim.addEventListener('click', (e) => { if (e.target === receiptScrim) closeReceipt(); });
  if (receiptRetryBtn) receiptRetryBtn.addEventListener('click', () => {
    window.location.reload();
  });

  // Run on page load
  handlePaymentReturn();

  init();

})();



/* ═══════════════════════════════════════════════════════════════════════════
   REVIEWS MODULE
   ═══════════════════════════════════════════════════════════════════════════ */
(() => {
  const form = document.getElementById('reviewForm');
  const list = document.getElementById('reviewsList');
  const successMsg = document.getElementById('formSuccess');
  const submitBtn = document.getElementById('reviewSubmitBtn');

  if (!form || !list) return;

  const mBook = window.location.pathname.match(/^\/books\/([^/]+)/);
  const reviewBookId = mBook ? mBook[1] : 'fake-god';

  loadReviews();

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const comment = document.getElementById('reviewComment').value.trim();
    if (!comment) return;
    submitBtn.disabled = true;
    submitBtn.textContent = '提交中…';
    const payload = {
      name: document.getElementById('reviewName').value.trim() || null,
      role_church: document.getElementById('reviewRole').value.trim() || null,
      comment: comment,
      contact: document.getElementById('reviewContact').value.trim() || null,
      book_id: reviewBookId,
    };
    try {
      const res = await fetch('/api/reviews', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
      if (res.ok) {
        form.reset();
        successMsg.style.display = 'block';
        setTimeout(() => { successMsg.style.display = 'none'; }, 4000);
        loadReviews();
      } else { throw new Error('Submit failed'); }
    } catch (err) {
      console.error('[REVIEW]', err);
    } finally {
      submitBtn.disabled = false;
      submitBtn.textContent = '提交回应';
    }
  });

  async function loadReviews() {
    try {
      const res = await fetch(`/api/reviews?book_id=${encodeURIComponent(reviewBookId)}`);
      const reviews = await res.json();
      if (!reviews.length) { list.innerHTML = '<p class="reviews-empty">暂无回应。</p>'; return; }
      list.innerHTML = reviews.map(r => `
        <div class="review-card">
          <div class="review-meta">${r.name || '匿名'} ${r.role_church ? '· ' + r.role_church : ''}</div>
          <div class="review-body">${escapeHtml(r.comment)}</div>
          <div class="review-date">${new Date(r.created_at).toLocaleDateString('zh-CN')}</div>
        </div>
      `).join('');
    } catch (err) {
      list.innerHTML = '<p class="reviews-empty">加载失败。</p>';
    }
  }

  function escapeHtml(str) {
    return str.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
  }
})();
