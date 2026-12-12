# -*- coding: utf-8 -*-
"""Build static image assets and chapter JSON for 《死后的科学》 (afterlife) in manuscript-001.

Single-Source-of-Truth build — reads ONLY primary source files (zero dependency on legacy HTMLs):
  - 50-manuscript/死后的科学-全书四部分.md (原版 / lang='zh')
  - 50-manuscript/死后的科学-长辈版.md (简易阅读版·长辈版 / lang='zh-easy')
  - 50-manuscript/书架上的观察.md
  - 40-visual/制作/案例/<CID>/{art.png, case.json, diagram.json}
  - 40-visual/制作/diagram_config.json
  - 40-visual/制作/glossary_data.json + glossary-images/
  - 40-visual/制作/章节插画/P*-*/art.png (via Markdown links)
  - 40-visual/cover/cover-zh-heartbeat-author-2048x3072.png

Outputs inside manuscript-001/:
  - image/afterlife/cover.jpg
  - image/afterlife/media/<hash>.<ext>  (cleanly rebuilt each run, zero orphan images)
  - api/db/afterlife-data.json
"""
import base64
import hashlib
import html as html_lib
import io
import json
import os
import re
import sys

from PIL import Image

SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
REPO_ROOT = os.path.dirname(SCRIPT_DIR)
PROJECT_ROOT = os.path.dirname(REPO_ROOT)
VISUAL_MAKE_DIR = os.path.join(PROJECT_ROOT, '40-visual', '制作')

sys.path.insert(0, VISUAL_MAKE_DIR)
import dual_mode as dm
import build_parts as bp
import build_book as bb
import build_page as bpg
import build_glossary as bg
import make_diagram as md

FULL_MD_PATH = os.path.join(PROJECT_ROOT, '50-manuscript', '死后的科学-全书四部分.md')
ELDER_MD_PATH = os.path.join(PROJECT_ROOT, '50-manuscript', '死后的科学-长辈版.md')
SHELF_FALLBACK_PATH = os.path.join(PROJECT_ROOT, '50-manuscript', '书架上的观察.md')
COVER_SRC_PATH = os.path.join(PROJECT_ROOT, '40-visual', 'cover', 'cover-zh-heartbeat-author-2048x3072.png')
CASES_DIR = os.path.join(VISUAL_MAKE_DIR, '案例')

IMG_OUT_DIR = os.path.join(REPO_ROOT, 'image', 'afterlife')
MEDIA_OUT_DIR = os.path.join(IMG_OUT_DIR, 'media')
JSON_OUT_PATH = os.path.join(REPO_ROOT, 'api', 'db', 'afterlife-data.json')

# Track deduplicated saved media
saved_media = {}  # hash_key -> public_url


def ensure_dirs(clean_media=True):
    os.makedirs(IMG_OUT_DIR, exist_ok=True)
    os.makedirs(MEDIA_OUT_DIR, exist_ok=True)
    os.makedirs(os.path.dirname(JSON_OUT_PATH), exist_ok=True)
    if clean_media:
        saved_media.clear()
        for fn in os.listdir(MEDIA_OUT_DIR):
            fp = os.path.join(MEDIA_OUT_DIR, fn)
            if os.path.isfile(fp):
                os.remove(fp)


def build_cover():
    dst = os.path.join(IMG_OUT_DIR, 'cover.jpg')
    im = Image.open(COVER_SRC_PATH).convert('RGB')
    target_w = 800
    target_h = max(1, int(im.height * target_w / im.width))
    im = im.resize((target_w, target_h), Image.LANCZOS)
    im.save(dst, 'JPEG', quality=84, optimize=True)
    return os.path.getsize(dst)


def save_image_bytes(raw_bytes, mime_sub):
    """Deduplicate by SHA-1 and save web-optimized static image under /image/afterlife/media/."""
    h = hashlib.sha1(raw_bytes).hexdigest()[:12]
    if h in saved_media:
        return saved_media[h]

    ext = 'jpg'
    out_bytes = raw_bytes
    try:
        im = Image.open(io.BytesIO(raw_bytes))
        has_alpha = (im.mode in ('RGBA', 'LA') or (im.mode == 'P' and 'transparency' in im.info))
        if im.width > 1200:
            new_h = max(1, int(im.height * 1200 / im.width))
            im = im.resize((1200, new_h), Image.LANCZOS)
        buf = io.BytesIO()
        if has_alpha:
            ext = 'png'
            im.save(buf, 'PNG', optimize=True)
        else:
            ext = 'jpg'
            im.convert('RGB').save(buf, 'JPEG', quality=82, optimize=True)
        candidate = buf.getvalue()
        # Keep whichever is smaller if original was already compact JPEG
        if ext == 'jpg' and mime_sub in ('jpeg', 'jpg') and len(raw_bytes) <= len(candidate) and im.width <= 1200:
            out_bytes = raw_bytes
        else:
            out_bytes = candidate
    except Exception:
        ext = 'png' if 'png' in mime_sub else 'jpg'

    filename = f'{h}.{ext}'
    out_path = os.path.join(MEDIA_OUT_DIR, filename)
    with open(out_path, 'wb') as f:
        f.write(out_bytes)
    url = f'/image/afterlife/media/{filename}'
    saved_media[h] = url
    return url


DATA_IMG_RE = re.compile(r'<img\b([^>]*?)src=(["\'])data:image/([^;]+);base64,([^"\']+)\2([^>]*)>', re.I | re.S)


def extract_and_rewrite_images(html_str):
    """Replace all data:image base64 URIs with static /image/afterlife/media/<hash>.<ext> URLs."""
    def _repl(m):
        pre, quote, mime_sub, b64_data, post = m.group(1), m.group(2), m.group(3).lower(), m.group(4), m.group(5)
        raw = base64.b64decode(b64_data)
        url = save_image_bytes(raw, mime_sub)
        attrs = (pre + ' ' + post).strip()
        if 'loading=' not in attrs:
            attrs = 'loading="lazy" ' + attrs
        if 'decoding=' not in attrs:
            attrs = 'decoding="async" ' + attrs
        attrs = re.sub(r'\s+', ' ', attrs).strip()
        return f'<img {attrs} src="{url}">' if attrs else f'<img loading="lazy" decoding="async" src="{url}">'

    return DATA_IMG_RE.sub(_repl, html_str)


def rewrite_case_xrefs(html_str, cid_to_ring_chapter):
    """Convert any href to #case-CID or 死后的科学-第二部分-案例.html#... into SPA data-goto links."""
    def _case_repl(m):
        prefix = m.group(1)
        cid = m.group(2)
        target_ch = cid_to_ring_chapter.get(cid, 'af-ring1')
        return f'{prefix}href="#case-{cid}" data-goto="reader" data-chapter="{target_ch}" data-anchor="case-{cid}"'

    html_str = re.sub(
        r'(<a\b[^>]*?)\bhref="(?:死后的科学-第二部分-案例\.html)?#case-([A-Z]-\d+[a-z]?)"',
        _case_repl,
        html_str,
    )

    part_map = {
        '死后的科学-第一部分-开篇.html': ('af-part1', ''),
        '死后的科学-第三部分-门后看见了什么.html': ('af-part3', ''),
        '死后的科学-第四部分-结尾.html': ('af-part4', ''),
        '死后的科学-第二部分-案例.html#ring-2': ('af-ring2', 'ring-2'),
        '死后的科学-第二部分-案例.html#ring-4': ('af-ring4', 'ring-4'),
        '死后的科学-第二部分-案例.html#shelf': ('af-part2-intro', 'shelf'),
        '死后的科学-第二部分-案例.html#special': ('af-part2-end', 'special'),
        '死后的科学-第二部分-案例.html': ('af-part2-intro', ''),
    }
    for old_href, (ch_id, anchor) in part_map.items():
        anchor_attr = f' data-anchor="{anchor}"' if anchor else ''
        html_str = html_str.replace(
            f'href="{old_href}"',
            f'href="#{anchor or ch_id}" data-goto="reader" data-chapter="{ch_id}"{anchor_attr}',
        )

    return html_str


def render_guide(md_guide):
    body = re.sub(r'^## 读前说明[^\n]*\n+', '', md_guide.strip())
    inner = dm.render_md_blocks(body)
    return f'<div class="af-content">\n<div class="key">\n{inner}\n</div>\n</div>'


def render_part1(md_p1, is_easy=False):
    secs = bp.render_part1_elder_sections(md_p1) if is_easy else bp.render_part1_full_sections(md_p1)
    return '<div class="af-content">\n' + '\n'.join(f'<section class="af-sec">{s}</section>' for s in secs) + '\n</div>'


def render_case_single(num, cid, case_obj, is_elder, cid_to_ring_chapter, diagram_config):
    case_dir = os.path.join(CASES_DIR, cid)
    case_json_path = os.path.join(case_dir, 'case.json')
    with open(case_json_path, encoding='utf-8') as f:
        case_json = json.load(f)

    parts = []

    # 1. Hero illustration directly from 40-visual/制作/案例/<CID>/art.png
    art_path = os.path.join(case_dir, 'art.png')
    if os.path.isfile(art_path):
        with open(art_path, 'rb') as f:
            art_bytes = f.read()
        art_url = save_image_bytes(art_bytes, 'png')
        art_alt = html_lib.escape(case_json.get('art_alt', ''), quote=True)
        art_cap = html_lib.escape(case_json.get('art_caption', ''), quote=False)
        parts.append(
            f'<div class="hero">'
            f'<img loading="lazy" decoding="async" alt="{art_alt}" src="{art_url}">'
            f'<div class="cap">{art_cap}</div>'
            f'</div>'
        )

    # 2. Header
    if is_elder:
        tag_html = f'第 {num} 案'
        title_html = dm.inline_md(case_obj['title'])
    else:
        ring_txt = html_lib.escape(case_json.get('ring', ''), quote=False)
        cid_esc = html_lib.escape(cid, quote=False)
        tag_html = f'{ring_txt} · {cid_esc}' if ring_txt else cid_esc
        title_html = html_lib.escape(case_json.get('title') or case_obj['title'], quote=False)
    sub_html = html_lib.escape(case_json.get('subtitle', ''), quote=False)
    parts.append(
        f'<div class="head"><p class="tag">{tag_html}</p><h1>{title_html}</h1><p class="sub">{sub_html}</p></div>'
    )

    # 3. Mobile-first relationship card directly from diagram.json + diagram_config.json
    diag_html = md.render_diagram_html(cid, config=diagram_config)
    if diag_html:
        who_h = html_lib.escape(case_json.get('who_heading') or '这件事里有哪些人', quote=False)
        parts.append(f'<section class="who"><div class="in"><h3>{who_h}</h3>\n{diag_html}</div></section>')

    # 4. Narrative body
    col_html = bb.render_case_col(case_obj, is_elder=is_elder)
    parts.append(f'<article id="case-art-{cid}">\n{col_html}\n</article>')

    # 5. Credit footer directly from case.json + glossary-images
    bpg.warnings.clear()
    foot_open, foot_close = bpg.footer_block(case_json)
    footer_html = extract_and_rewrite_images(f'{foot_open}\n{foot_close}')
    parts.append(footer_html)

    body = rewrite_case_xrefs('\n'.join(parts), cid_to_ring_chapter)
    return f'<section class="af-case" id="case-{cid}">\n{body}\n</section>'


def render_part2_intro(p2_data, is_elder, cid_to_ring_chapter):
    parts = []
    if p2_data['front']:
        fr_title, fr_body = p2_data['front']
        parts.append(
            f'<section class="af-front" id="front">\n'
            f'<h2>{dm.inline_md(fr_title)}</h2>\n'
            f'{bb.paras(fr_body, xref=(not is_elder))}\n'
            f'</section>'
        )

    shelf_fallback = open(SHELF_FALLBACK_PATH, encoding='utf-8').read().replace('\r\n', '\n') if not is_elder else ''
    sh_html = bb.render_shelf_inner(p2_data['shelf'], shelf_fallback)
    if sh_html:
        parts.append(f'<section class="af-shelf" id="shelf">\n{sh_html}\n</section>')

    toc_blocks = []
    count = 0
    for ring_idx, (r_title, _r_lead, r_cids) in enumerate(p2_data['rings'], 1):
        ch_id = f'af-ring{ring_idx}'
        items_html = []
        for cid in r_cids:
            count += 1
            c_obj = p2_data['cases'][cid]
            cid_badge = '' if is_elder else f' <span class="af-cid">({cid})</span>'
            items_html.append(
                f'<li><a href="#case-{cid}" data-goto="reader" data-chapter="{ch_id}" data-anchor="case-{cid}">'
                f'<span class="af-num">{count:02d}</span>'
                f'<span class="af-ctitle">{dm.inline_md(c_obj["title"])}</span>'
                f'{cid_badge}</a></li>'
            )
        toc_blocks.append(
            f'<div class="af-ring-toc">'
            f'<h3><a href="#ring-{ring_idx}" data-goto="reader" data-chapter="{ch_id}">{dm.inline_md(r_title)}</a></h3>'
            f'<ol>{"".join(items_html)}</ol>'
            f'</div>'
        )

    tip = (
        '提示：这九十一个真事不用从头啃到尾。点击下面任意标题即可直接进入对应案例；看够了，随时翻到第三、第四部分。'
        if is_elder else
        '提示：这 91 项记录不必逐条顺序读完。点击任意标题即可直接跳到对应环与案例；看够了，随时翻到第三、第四部分。'
    )
    parts.append(
        f'<section class="af-p2-index" id="part2-index">\n'
        f'<h2>第二部分 · 91 案目录</h2>\n'
        f'<div class="key"><p>{tip}</p></div>\n'
        f'{"".join(toc_blocks)}\n'
        f'</section>'
    )

    out = '<div class="af-content">\n' + '\n'.join(parts) + '\n</div>'
    return rewrite_case_xrefs(out, cid_to_ring_chapter)


def render_ring_chapter(ring_idx, ring_tuple, cases_dict, ring_summary, start_num, is_elder, cid_to_ring_chapter, diagram_config):
    r_title, r_lead, r_cids = ring_tuple
    chunks = [
        f'<section class="af-ring" id="ring-{ring_idx}"><div class="in">\n'
        f'<h2>{dm.inline_md(r_title)}</h2>\n'
        f'{bb.paras(r_lead, xref=(not is_elder))}\n'
        f'</div></section>'
    ]
    num = start_num
    for cid in r_cids:
        num += 1
        chunks.append(render_case_single(f'{num:02d}', cid, cases_dict[cid], is_elder, cid_to_ring_chapter, diagram_config))

    if ring_summary:
        rs_html = bb.render_ring_summary_inner(ring_summary, xref=(not is_elder))
        chunks.append(
            f'<section class="af-ring-summary" id="ring-{ring_idx}-summary"><div class="in">\n'
            f'{rs_html}\n'
            f'</div></section>'
        )

    out = '<div class="af-content">\n' + '\n'.join(chunks) + '\n</div>'
    return rewrite_case_xrefs(out, cid_to_ring_chapter), num


def render_part2_end(p2_data, special_md, is_elder, cid_to_ring_chapter):
    chunks = []
    if p2_data['closing']:
        cl_title, cl_body = p2_data['closing']
        chunks.append(
            f'<section class="af-end" id="end">\n'
            f'<h2>{dm.inline_md(cl_title)}</h2>\n'
            f'{bb.paras(cl_body, xref=(not is_elder))}\n'
            f'</section>'
        )
    if special_md.strip():
        sp_title = '特别说明：经受住三百四十五年考验的记录' if is_elder else '特别说明：经受住 345 年时间考验的记录'
        sp_lead = '三百四十五年来，东西越查越细，这些记录没有被时间淘汰' if is_elder else '从 1680 年小册子到 2025 年多中心临床记录，看时间如何检验这 91 项证据'
        sp_inner = bb.render_special_inner(special_md, xref=(not is_elder))
        chunks.append(
            f'<section class="af-special" id="special">\n'
            f'<div class="af-special-head"><h2>{sp_title}</h2><p class="lead">{sp_lead}</p></div>\n'
            f'{sp_inner}\n'
            f'</section>'
        )
    out = '<div class="af-content">\n' + '\n'.join(chunks) + '\n</div>'
    return rewrite_case_xrefs(out, cid_to_ring_chapter)


def render_part3(md_p3, is_elder, cid_to_ring_chapter):
    sec = bp.parse_part3(md_p3, xref=(not is_elder))
    chunks = []
    for key in ('door', 'gates'):
        t, b = sec[key]
        chunks.append(f'<section class="af-sec"><h2>{dm.inline_md(t)}</h2>\n{b}</section>')

    chunks.append(f'<h2 id="p3-stations">{dm.inline_md(sec["stations_title"])}</h2>')
    if sec.get('stations_intro'):
        chunks.append(sec['stations_intro'])
    elif is_elder:
        chunks.append('<div class="quote"><p>以下五站穿插了几位亲历者的自述，用来说明走到门后的人大致遇见了什么，都标明了事发和成书时间。</p></div>')

    for idx, (st_t, st_b) in enumerate(sec['stations'], 1):
        chunks.append(f'<section class="af-sec" id="p3-st-{idx}"><h3>{dm.inline_md(st_t)}</h3>\n{st_b}</section>')

    dt, db = sec['dark']
    chunks.append(f'<section class="af-sec" id="p3-dark"><h2>{dm.inline_md(dt)}</h2>\n{db}</section>')

    st, sb = sec['sum']
    chunks.append(f'<section class="af-sec" id="p3-sum"><div class="prove">\n<h3>{dm.inline_md(st)}</h3>\n{sb}\n</div></section>')

    if not is_elder and sec.get('src'):
        chunks.append(f'<div class="part-src" id="p3-src"><h3>出处</h3>\n{sec["src"]}\n</div>')

    out = '<div class="af-content">\n' + '\n'.join(chunks) + '\n</div>'
    return rewrite_case_xrefs(out, cid_to_ring_chapter)


def render_part4(md_p4, elder_p4_md, is_elder):
    sec = bp.parse_part4(md_p4)
    chunks = []
    at, ab = sec['after']
    chunks.append(f'<section class="af-sec" id="p4-after"><h2>{dm.inline_md(at)}</h2>\n{ab}</section>')
    if not is_elder and sec.get('src'):
        chunks.append(f'<div class="part-src" id="p4-src"><h3>出处</h3>\n{sec["src"]}\n</div>')

    ft, fb = sec['final']
    chunks.append(f'<section class="af-sec af-end" id="p4-final"><h2>{dm.inline_md(ft)}</h2>\n{fb}</section>')

    mt, mb = sec['meaning']
    chunks.append(f'<section class="af-sec" id="p4-meaning"><h2>{dm.inline_md(mt)}</h2>\n{mb}</section>')

    e_sec = bp.parse_part4(elder_p4_md) if not is_elder else sec
    if 'children' in e_sec:
        ct, cb = e_sec['children']
        note = '' if is_elder else '<div class="quote"><p>如果你打算把这本书送给家里的长辈看，可以把全书切到「简易版」，并参考下面这页陪读建议。</p></div>\n'
        chunks.append(f'<section class="af-sec" id="p4-children"><h2>{dm.inline_md(ct)}</h2>\n{note}<div class="key">\n{cb}\n</div></section>')

    return '<div class="af-content">\n' + '\n'.join(chunks) + '\n</div>'


def render_appendix(cid_to_ring_chapter, is_elder, appendix_parts):
    note_html = (
        '<div class="quote"><p>本附录供有需要的读者或子女查对原文出处。平时阅读正文时不必逐条翻查。</p></div>\n'
        if is_elder else ''
    )
    combined = (
        f'<div class="af-content af-appendix">\n'
        f'{note_html}{appendix_parts["stats_html"]}\n'
        f'{appendix_parts["ctrl_html"]}\n'
        f'{appendix_parts["main_html"]}\n'
        f'</div>'
    )
    combined = extract_and_rewrite_images(combined)
    combined = rewrite_case_xrefs(combined, cid_to_ring_chapter)
    return combined


def render_support():
    return """
<p class="pullquote">如果这本书曾触动你，<br/>你可以选择支持它继续走下去。</p>

<p style="text-align:center;font-size:14px;color:var(--ink-soft);line-height:1.9;">
把这本书分享给你认识的人——<br/>
<strong>转发这个网站链接，就是最大的支持。</strong>
</p>

<div class="support-share">
  <button class="support-share-btn" data-share="whatsapp">
    <svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor"><path d="M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51-.173-.008-.371-.01-.57-.01-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347z"/><path d="M12 0C5.373 0 0 5.373 0 12c0 2.625.846 5.059 2.284 7.034L.789 23.492a.5.5 0 00.612.616l4.584-1.476A11.96 11.96 0 0012 24c6.627 0 12-5.373 12-12S18.627 0 12 0zm0 22c-2.24 0-4.326-.724-6.022-1.95l-.422-.318-2.732.88.896-2.675-.348-.453A9.96 9.96 0 012 12C2 6.477 6.477 2 12 2s10 4.477 10 10-4.477 10-10 10z"/></svg>
    WhatsApp
  </button>
  <button class="support-share-btn" data-share="telegram">
    <svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor"><path d="M11.944 0A12 12 0 0 0 0 12a12 12 0 0 0 12 12 12 12 0 0 0 12-12A12 12 0 0 0 12 0a12 12 0 0 0-.056 0zm4.962 7.224c.1-.002.321.023.465.14a.506.506 0 0 1 .171.325c.016.093.036.306.02.472-.18 1.898-.962 6.502-1.36 8.627-.168.9-.499 1.201-.82 1.23-.696.065-1.225-.46-1.9-.902-1.056-.693-1.653-1.124-2.678-1.8-1.185-.78-.417-1.21.258-1.91.177-.184 3.247-2.977 3.307-3.23.007-.032.014-.15-.056-.212s-.174-.041-.249-.024c-.106.024-1.793 1.14-5.061 3.345-.479.33-.913.49-1.302.48-.428-.008-1.252-.241-1.865-.44-.752-.245-1.349-.374-1.297-.789.027-.216.325-.437.893-.663 3.498-1.524 5.83-2.529 6.998-3.014 3.332-1.386 4.025-1.627 4.476-1.635z"/></svg>
    Telegram
  </button>
  <button class="support-share-btn" data-share="copy">
    <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="9" y="9" width="13" height="13" rx="2" ry="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>
    复制链接
  </button>
</div>

<div class="support-divider"></div>

<p style="text-align:center;font-size:14px;color:var(--ink-soft);line-height:1.9;margin-bottom:8px;">
如果你愿意支持作者继续写作，<br/>
任何金额都是一份鼓励。
</p>

<div class="support-form">
  <div class="support-currency">
    <button class="support-cur-btn is-on" data-cur="myr">MYR</button>
    <button class="support-cur-btn" data-cur="usd">USD</button>
  </div>
  <div class="support-custom">
    <input type="number" min="2" max="9999" placeholder="谢谢你的鼓励" value="" />
  </div>
  <button class="support-pay-btn">支持这本书</button>
  <p class="support-note">通过 Stripe 安全支付 · 无需注册</p>
</div>

<p style="text-align:center;font-size:13px;color:var(--ink-mute);line-height:1.8;margin-top:24px;">
任何疑问，可联系作者：<br/>
<a href="https://wa.me/601121000099" target="_blank" rel="noopener" style="color:var(--accent);text-decoration:underline;text-underline-offset:3px;">WhatsApp 601121000099</a>
</p>
""".strip()


def main():
    sys.stdout.reconfigure(encoding='utf-8')
    ensure_dirs(clean_media=True)
    cover_bytes = build_cover()
    print(f'[COVER] Saved cover.jpg ({cover_bytes // 1024} KB)')

    diagram_config = md.load_config()
    appendix_parts = bg.render_appendix_inner()

    full_md = open(FULL_MD_PATH, encoding='utf-8').read()
    elder_md = open(ELDER_MD_PATH, encoding='utf-8').read()

    f_sec = dm.split_top_book(full_md)
    e_sec = dm.split_top_book(elder_md)
    fp2 = dm.parse_part2_sections(f_sec['p2'])
    ep2 = dm.parse_part2_sections(e_sec['p2'])

    assert len(fp2['rings']) == 7 and len(ep2['rings']) == 7, 'Expected 7 rings in both editions'
    assert len(fp2['cases']) == 91 and len(ep2['cases']) == 91, f'Expected 91 cases, got {len(fp2["cases"])} / {len(ep2["cases"])}'

    cid_to_ring_chapter = {}
    for ring_idx, (_rt, _rl, r_cids) in enumerate(fp2['rings'], 1):
        for cid in r_cids:
            cid_to_ring_chapter[cid] = f'af-ring{ring_idx}'

    chapters_meta = [
        {'id': 'af-guide',       'sort_order': 0,  'chapter_num': 'i',  'part_group': 'af-front',      'page_num': None},
        {'id': 'af-part1',       'sort_order': 1,  'chapter_num': '01', 'part_group': 'af-p1',         'page_num': None},
        {'id': 'af-part2-intro', 'sort_order': 2,  'chapter_num': '02', 'part_group': 'af-p2',         'page_num': None},
        {'id': 'af-ring1',       'sort_order': 3,  'chapter_num': '03', 'part_group': 'af-p2',         'page_num': None},
        {'id': 'af-ring2',       'sort_order': 4,  'chapter_num': '04', 'part_group': 'af-p2',         'page_num': None},
        {'id': 'af-ring3',       'sort_order': 5,  'chapter_num': '05', 'part_group': 'af-p2',         'page_num': None},
        {'id': 'af-ring4',       'sort_order': 6,  'chapter_num': '06', 'part_group': 'af-p2',         'page_num': None},
        {'id': 'af-ring5',       'sort_order': 7,  'chapter_num': '07', 'part_group': 'af-p2',         'page_num': None},
        {'id': 'af-ring6',       'sort_order': 8,  'chapter_num': '08', 'part_group': 'af-p2',         'page_num': None},
        {'id': 'af-ring7',       'sort_order': 9,  'chapter_num': '09', 'part_group': 'af-p2',         'page_num': None},
        {'id': 'af-part2-end',   'sort_order': 10, 'chapter_num': '10', 'part_group': 'af-p2',         'page_num': None},
        {'id': 'af-part3',       'sort_order': 11, 'chapter_num': '11', 'part_group': 'af-p3',         'page_num': None},
        {'id': 'af-part4',       'sort_order': 12, 'chapter_num': '12', 'part_group': 'af-p4',         'page_num': None},
        {'id': 'af-appendix',    'sort_order': 13, 'chapter_num': '·',  'part_group': 'af-appendix',   'page_num': None},
        {'id': 'af-support',     'sort_order': 14, 'chapter_num': '·',  'part_group': 'af-backmatter', 'page_num': None},
    ]

    contents = []

    def add_content(cid, lang, title, subtitle, part_label, body_html):
        body_html = extract_and_rewrite_images(body_html)
        assert 'data:image/' not in body_html, f'Base64 data:image found in {cid} ({lang})'
        contents.append({
            'chapter_id': cid,
            'lang': lang,
            'title': title,
            'subtitle': subtitle,
            'part_label': part_label,
            'body_html': body_html,
        })

    # 1. af-guide
    add_content('af-guide', 'zh', '读前说明：怎么读这本书', '死，不是结束——书里摆出足够多、能核对的真实记录，来证明这件事。', '读前说明', render_guide(f_sec['guide']))
    add_content('af-guide', 'zh-easy', '读前说明：怎么读这本书', '人死了，并不是什么都没了。书里摆出足够多、有医院和家人能核对的真事。', '读前说明', render_guide(e_sec['guide']))

    # 2. af-part1
    add_content('af-part1', 'zh', '第一部分：开篇', '人类所见，不能穷尽全部真实；人类所不见的，不能推出它不存在。', '第一部分 · 开篇', render_part1(f_sec['p1'], is_easy=False))
    add_content('af-part1', 'zh-easy', '第一部分：先看一件每天都在发生的事', '人眼睛能看见的，不是全部的真实；人眼睛看不见的，不能说它不存在。', '第一部分 · 开篇', render_part1(e_sec['p1'], is_easy=True))

    # 3. af-part2-intro
    add_content('af-part2-intro', 'zh', '引言、三条质疑与 91 案目录', '第二部分：案例（7 环，91 案）', '第二部分 · 案例（7 环 91 案）', render_part2_intro(fp2, is_elder=False, cid_to_ring_chapter=cid_to_ring_chapter))
    add_content('af-part2-intro', 'zh-easy', '引言、三条疑问与九十一个真事目录', '第二部分：九十一个真事', '第二部分 · 九十一个真事', render_part2_intro(ep2, is_elder=True, cid_to_ring_chapter=cid_to_ring_chapter))

    # 4-10. af-ring1 .. af-ring7
    ring_subtitles_zh = [
        '24 案（第 01–24 案）：心脏骤停、手术离体、先天盲聋与临终清醒',
        '15 案（第 25–39 案）：跨药物、跨文化、跨信仰与痛苦濒死体验',
        '22 案（第 40–61 案）：临终的人，遇见了他不知道已死、或从未见过的死者',
        '15 案（第 62–76 案）：远方不知情的人，先知道了',
        '3 案（第 77–79 案）：床边健康的人，也看见了',
        '9 案（第 80–88 案）：同一把尺：出错的记录和脑电的记录',
        '3 案（第 89–91 案）：临终的人“去”了远方，远方的人同时看见他',
    ]
    ring_subtitles_easy = [
        '第 01–24 案：大医院心脏停跳抢救、盲人看见、老人临终突然清醒',
        '第 25–39 案：不管吃什么药、什么背景、信不信教，见到的骨架构成相同',
        '第 40–61 案：临终的人，看见了没人告诉他已走的亲人',
        '第 62–76 案：远方还不知道消息的亲友，先在家里看见或听见了',
        '第 77–79 案：守在床边身体健康的亲友和医护，也一齐看见听见了',
        '第 80–88 案：不藏着掖着——看错的记录、没看到的记录和脑电研究一起摆出来',
        '第 89–91 案：临终的人“去”了远方亲人身边，两边的时间和细节对上了',
    ]
    f_num = 0
    e_num = 0
    for r_idx in range(1, 8):
        f_tuple = fp2['rings'][r_idx - 1]
        e_tuple = ep2['rings'][r_idx - 1]
        f_html, f_num = render_ring_chapter(r_idx, f_tuple, fp2['cases'], fp2['ring_summaries'].get(r_idx), f_num, False, cid_to_ring_chapter, diagram_config)
        e_html, e_num = render_ring_chapter(r_idx, e_tuple, ep2['cases'], ep2['ring_summaries'].get(r_idx), e_num, True, cid_to_ring_chapter, diagram_config)
        add_content(f'af-ring{r_idx}', 'zh', f_tuple[0], ring_subtitles_zh[r_idx - 1], '第二部分 · 案例（7 环 91 案）', f_html)
        add_content(f'af-ring{r_idx}', 'zh-easy', e_tuple[0], ring_subtitles_easy[r_idx - 1], '第二部分 · 九十一个真事', e_html)

    assert f_num == 91 and e_num == 91, f'Case count mismatch: {f_num} / {e_num}'

    # 11. af-part2-end
    add_content('af-part2-end', 'zh', '合起来看与 345 年时间记录表', '七环并排合观，以及 1680–2025 年时间密度检验', '第二部分 · 案例（7 环 91 案）', render_part2_end(fp2, f_sec['special'], False, cid_to_ring_chapter))
    add_content('af-part2-end', 'zh-easy', '合起来看与三百四十五年记录表', '七件事合在一起看，以及三百四十五年的时间检验', '第二部分 · 九十一个真事', render_part2_end(ep2, e_sec['special'], True, cid_to_ring_chapter))

    # 12. af-part3
    add_content('af-part3', 'zh', '第三部分：门后看见了什么', '走到门廊又折返的人画出的第一站轮廓——门缝，不是全图。', '第三部分 · 门后看见了什么', render_part3(f_sec['p3'], False, cid_to_ring_chapter))
    add_content('af-part3', 'zh-easy', '第三部分：门后看见了什么', '走到门边又回来的人，看见的几乎是同一条路。', '第三部分 · 门后看见了什么', render_part3(e_sec['p3'], True, cid_to_ring_chapter))

    # 13. af-part4
    add_content('af-part4', 'zh', '第四部分：结尾', '回来以后的人如何面对死亡，以及跨越三百四十五年的回答。', '第四部分 · 结尾', render_part4(f_sec['p4'], e_sec['p4'], is_elder=False))
    add_content('af-part4', 'zh-easy', '第四部分：结尾（含给送书的孩子）', '见过那一面的人后来怎样面对死亡，以及给父母和孩子的话。', '第四部分 · 结尾', render_part4(e_sec['p4'], e_sec['p4'], is_elder=True))

    # 14. af-appendix
    add_content('af-appendix', 'zh', '附录：参考人物、书目与论文', '汇总全书实际引用的 87 位学者与作者、33 部专著、40 篇期刊论文与调查报告', '附录', render_appendix(cid_to_ring_chapter, is_elder=False, appendix_parts=appendix_parts))
    add_content('af-appendix', 'zh-easy', '附录：参考人物、书目与论文', '供子女或读者核对原文出处：87 位学者、33 部专著与 40 篇期刊论文', '附录', render_appendix(cid_to_ring_chapter, is_elder=True, appendix_parts=appendix_parts))

    # 15. af-support
    sup_html = render_support()
    add_content('af-support', 'zh', '支持这本书', '', '支持与分享', sup_html)
    add_content('af-support', 'zh-easy', '支持这本书', '', '支持与分享', sup_html)

    book_meta = {
        'id': 'afterlife',
        'slug': 'afterlife',
        'title_zh': '死后的科学',
        'title_en': 'The Science of Afterlife',
        'author_zh': '颜志鸿',
        'author_en': 'Gan Zhi Hong',
        'is_published': True,
        'sort_order': 1,
        'subtitle_zh': '死，不是结束',
        'subtitle_en': 'Death Is Not the End',
        'eyebrow_zh': '三百四十五年真实记录|七环九十一案|原版 · 简易版',
        'eyebrow_en': '345 Years of Records|91 Cases|Full & Easy Editions',
        'cover_image': '/image/afterlife/cover.jpg',
        'cover_verse_zh': '书里摆出足够多、能核对的真实记录，来证明这件事。',
        'cover_verse_en': 'Verifiable real-world records across 345 years.',
        'cover_verse_ref': '《死后的科学》',
        'volume_label': 'The Science of Afterlife',
        'edition_year_zh': '初版　·　2026',
        'edition_year_en': 'First Edition · 2026',
        'accent_word_zh': '科学',
        'accent_word_en': 'Afterlife',
        'variants_json': json.dumps([
            {'code': 'zh', 'label': '原版', 'longLabel': '原版'},
            {'code': 'zh-easy', 'label': '简易版', 'longLabel': '简易阅读版（长辈版）'},
        ], ensure_ascii=False),
    }

    payload = {
        'book': book_meta,
        'chapters': chapters_meta,
        'contents': contents,
    }
    with open(JSON_OUT_PATH, 'w', encoding='utf-8', newline='\n') as f:
        json.dump(payload, f, ensure_ascii=False)

    total_media_bytes = sum(
        os.path.getsize(os.path.join(MEDIA_OUT_DIR, fn))
        for fn in os.listdir(MEDIA_OUT_DIR)
    )
    print(f'[MEDIA] {len(saved_media)} unique static images saved ({total_media_bytes / 1e6:.2f} MB)')
    print(f'[JSON] Saved {JSON_OUT_PATH} ({os.path.getsize(JSON_OUT_PATH) / 1e6:.2f} MB)')
    print(f'[DATA] {len(chapters_meta)} chapters x 2 editions = {len(contents)} entries')


if __name__ == '__main__':
    main()
