// Roler markup in the browser: a parser that follows the bot's documented validation rules,
// and a renderer that draws the result as a Discord message. Used by the panel editor and
// the reusable-templates demo.

import { pageStrings } from '../i18n';

const ui = pageStrings();

export type Attrs = Record<string, string>;
type Color = 'blurple' | 'green' | 'red' | 'grey';

export interface Button {
  label: string;
  emoji: string;
  color: Color;
  mode: string;
  disabled: boolean;
  kind: 'url' | 'template' | 'role';
  url?: string;
  template?: string;
  role?: string;
  key: string;
  n: number;
}

type Accessory = { t: 'thumb'; a: Attrs } | { t: 'btn'; b: Button };
type Comp =
  | { t: 'text'; lines: string[] }
  | { t: 'sep'; size: 'small' | 'large'; visible: boolean }
  | { t: 'row'; btns: Button[]; n: number }
  | { t: 'gallery'; items: Attrs[]; image?: boolean }
  | { t: 'section'; texts: string[]; acc: Accessory | null };

// line 0 means the message as a whole
export interface MarkupError {
  line: number;
  msg: string;
}

export interface Parsed {
  comps: Comp[];
  errors: MarkupError[];
  meta: { template?: Attrs; webhook?: Attrs };
}

export interface RenderOpts {
  stateful?: boolean;
  on?: string;
  off?: string;
  has?: Set<string>;
}

export const esc = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

export const now = () => {
  const t = new Date();
  return ui.discord.today(`${String(t.getHours()).padStart(2, '0')}:${String(t.getMinutes()).padStart(2, '0')}`);
};

export const errorText = (e: MarkupError) => (e.line ? ui.markup.lineError(e.line, e.msg) : e.msg);

const LINK = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5"/></svg>';
export const EYE = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/></svg>';

/* ---------- parser ---------- */

const COLORS: Color[] = ['blurple', 'green', 'red', 'grey'];
const KNOWN = ['button', 'separator', 'image', 'gallery', 'item', 'section', 'thumbnail', 'webhook', 'template'];
const ID = /^[A-Za-z0-9_-]{1,64}$/;
const isUrl = (u?: string) => /^https?:\/\/\S+$/i.test(u || '');

function attrs(s: string): Attrs {
  const o: Attrs = {};
  const re = /(\w+)=("([^"]*)"|<[^>]*>|[^\s\]]+)/g;
  let m;
  while ((m = re.exec(s))) o[m[1].toLowerCase()] = m[3] !== undefined ? m[3] : m[2];
  return o;
}

// all [button]…[/button] tags on a line, or null if the line holds anything else
function buttonsIn(line: string) {
  const out: { a: Attrs; label: string }[] = [];
  const rest = line.replace(/\[button\b([^\]]*)\]([\s\S]*?)\[\/button\]/gi, (_, a: string, label: string) => {
    out.push({ a: attrs(a), label: label.trim() });
    return '';
  });
  return out.length && !rest.trim() ? out : null;
}

// `lineRef` words a reference from line `from` to an earlier line `at`; the editor names blocks instead
export function parse(src: string, lineRef = (at: number, _from: number) => ui.markup.onLine(at)): Parsed {
  const errors: MarkupError[] = [], comps: Comp[] = [], meta: Parsed['meta'] = {}, buttons: Button[] = [];
  const say = ui.markup;
  const err = (line: number, msg: string) => errors.push({ line, msg });
  const lines = src.replace(/\r/g, '').split('\n');

  // a template pasted inside a ``` code block still works
  const fence = lines.findIndex(l => l.trim());
  if (fence >= 0 && lines[fence].trim().startsWith('```')) {
    lines[fence] = '';
    for (let k = lines.length - 1; k > fence; k--) if (lines[k].trim()) { if (lines[k].trim() === '```') lines[k] = ''; break; }
  }

  let text: string[] = [], row: { t: 'row'; btns: Button[]; n: number } | null = null, rows = 0, first = true;
  const flushText = () => { if (text.length) { comps.push({ t: 'text', lines: text }); text = []; } };
  const flushRow = () => {
    if (!row) return;
    if (row.btns.length > 5) err(row.n, say.rowTooMany(row.btns.length));
    rows++; comps.push(row); row = null;
  };
  const mkBtn = ({ a, label }: { a: Attrs; label: string }, n: number): Button => {
    const color = (a.color || 'blurple').toLowerCase().replace('gray', 'grey') as Color;
    const mode = (a.mode || 'toggle').toLowerCase();
    const disabled = String(a.disabled).toLowerCase() === 'true';
    if (!COLORS.includes(color)) err(n, say.badColor(a.color));
    if (!['toggle', 'add', 'remove'].includes(mode)) err(n, say.badMode(a.mode));
    if (a.url) {
      if (a.role || a.template) err(n, say.linkWithTarget);
      if (!isUrl(a.url)) err(n, say.linkBadUrl);
    }
    if (a.template) {
      if (a.role) err(n, say.templateWithRole);
      if (!label) err(n, say.templateNeedsLabel);
      if (!ID.test(a.template)) err(n, say.templateBadId);
    }
    if (!label && !a.emoji) err(n, say.needsLabelOrEmoji);
    else if (!a.role && !a.url && !a.template && !label) err(n, say.needsLabelForName);
    const kind = a.url ? 'url' : a.template ? 'template' : 'role';
    const b: Button = {
      label, emoji: a.emoji || '', color: COLORS.includes(color) ? color : 'blurple', mode, disabled, kind,
      url: a.url, template: a.template, role: a.role, n,
      key: kind === 'role' ? (a.role || label.toLowerCase()) : (a.template || a.url),
    };
    buttons.push(b);
    return b;
  };

  for (let i = 0; i < lines.length; i++) {
    const n = i + 1, line = lines[i].trim();
    if (!line) { flushText(); flushRow(); continue; }
    const wasFirst = first;
    first = false;
    let m;
    if ((m = line.match(/^\[template\b([^\]]*)\]$/i))) {
      if (!wasFirst) err(n, say.templateNotFirst);
      meta.template = attrs(m[1]);
      if (!ID.test(meta.template.id || '')) err(n, say.templateTagBadId);
      continue;
    }
    if ((m = line.match(/^\[webhook\b([^\]]*)\]$/i))) {
      const a = attrs(m[1]);
      if (a.name !== undefined && (!a.name || a.name.length > 80)) err(n, say.webhookName);
      if (a.avatar && !isUrl(a.avatar)) err(n, say.webhookAvatar);
      meta.webhook = a;
      continue;
    }
    if (line === '---') { flushText(); flushRow(); comps.push({ t: 'sep', size: 'large', visible: true }); continue; }
    if ((m = line.match(/^\[separator\b([^\]]*)\]$/i))) {
      flushText(); flushRow();
      const a = attrs(m[1]);
      comps.push({ t: 'sep', size: (a.size || 'large').toLowerCase() === 'small' ? 'small' : 'large', visible: String(a.visible || 'true').toLowerCase() !== 'false' });
      continue;
    }
    if ((m = line.match(/^\[image\b([^\]]*)\]$/i))) {
      flushText(); flushRow();
      const a = attrs(m[1]);
      if (!isUrl(a.url)) err(n, say.imageUrl);
      comps.push({ t: 'gallery', items: [a], image: true });
      continue;
    }
    if (/^\[gallery\]$/i.test(line)) {
      flushText(); flushRow();
      const items: Attrs[] = [];
      let j = i + 1, closed = false;
      for (; j < lines.length; j++) {
        const l = lines[j].trim();
        if (/^\[\/gallery\]$/i.test(l)) { closed = true; break; }
        const im = l.match(/^\[item\b([^\]]*)\]$/i);
        if (im) {
          const a = attrs(im[1]);
          if (!isUrl(a.url)) err(j + 1, say.galleryItemUrl);
          items.push(a);
        } else if (l) err(j + 1, say.galleryOnlyItems);
      }
      if (!closed) err(n, say.galleryUnclosed);
      if (items.length < 1 || items.length > 10) err(n, say.galleryCount(items.length));
      comps.push({ t: 'gallery', items });
      i = j;
      continue;
    }
    if (/^\[section\]$/i.test(line)) {
      flushText(); flushRow();
      const texts: string[] = [];
      let acc: Accessory | null = null, j = i + 1, closed = false;
      for (; j < lines.length; j++) {
        const l = lines[j].trim();
        if (/^\[\/section\]$/i.test(l)) { closed = true; break; }
        if (!l) continue;
        const tm = l.match(/^\[thumbnail\b([^\]]*)\]$/i);
        if (tm) {
          const a = attrs(tm[1]);
          if (!isUrl(a.url)) err(j + 1, say.thumbnailUrl);
          acc = { t: 'thumb', a };
          continue;
        }
        const bs = buttonsIn(l);
        if (bs) { acc = { t: 'btn', b: mkBtn(bs[bs.length - 1], j + 1) }; continue; }
        texts.push(l);
      }
      if (!closed) err(n, say.sectionUnclosed);
      if (texts.length < 1 || texts.length > 3) err(n, say.sectionTexts(texts.length));
      if (!acc) err(n, say.sectionNoAccessory);
      comps.push({ t: 'section', texts, acc });
      i = j;
      continue;
    }
    const bs = buttonsIn(line);
    if (bs) {
      flushText();
      if (!row) row = { t: 'row', btns: [], n };
      for (const b of bs) row.btns.push(mkBtn(b, n));
      continue;
    }
    if ((m = line.match(/^\[\/?([a-z]+)(\s[^\]]*)?\]/i))) {
      const tag = m[1].toLowerCase();
      if (tag === 'button') err(n, say.buttonUnclosed);
      else if (tag === 'thumbnail') err(n, say.thumbnailOutside);
      else if (tag === 'item') err(n, say.itemOutside);
      else if (!KNOWN.includes(tag)) err(n, say.unknownTag(m[1]));
      else err(n, say.misplacedTag(m[1]));
      continue;
    }
    flushRow();
    text.push(line);
  }
  flushText(); flushRow();
  if (rows > 5) err(0, say.tooManyRows(rows));

  // uniqueness: role IDs, template IDs and name-matched labels; disabled buttons are exempt
  const seen = { role: new Map<string, number>(), template: new Map<string, number>(), label: new Map<string, number>() };
  for (const b of buttons) {
    if (b.disabled || b.kind === 'url') continue;
    const bucket = b.kind === 'template' ? 'template' : b.role ? 'role' : 'label';
    const k = bucket === 'label' ? b.label.toLowerCase() : b.key;
    const at = seen[bucket].get(k);
    if (at === undefined) seen[bucket].set(k, b.n);
    else {
      const where = lineRef(at, b.n);
      err(b.n, bucket === 'label' ? say.duplicateLabel(b.label, where) : bucket === 'role' ? say.duplicateRole(where) : say.duplicateTemplate(where));
    }
  }
  if (!comps.length && !errors.length) err(0, say.empty);
  return { comps, errors, meta };
}

/* ---------- renderer ---------- */

// a custom emoji drawn from Discord's CDN, falling back to its initial if the ID doesn't resolve
function customEmoji(name: string, id: string, animated: boolean) {
  return `<span class="dc-cemoji" title=":${esc(name)}:"><img src="https://cdn.discordapp.com/emojis/${id}.${animated ? 'gif' : 'webp'}?size=48" alt=":${esc(name)}:">${esc(name[0].toUpperCase())}</span>`;
}

function inline(s: string) {
  return esc(s)
    .replace(/&lt;(a?):(\w+):(\d+)&gt;/g, (_, a: string, nm: string, id: string) => customEmoji(nm, id, !!a))
    .replace(/&lt;@&amp;\d+&gt;/g, `<span class="dc-mention">${ui.discord.mentionRole}</span>`)
    .replace(/&lt;@!?\d+&gt;/g, `<span class="dc-mention">${ui.discord.mentionUser}</span>`)
    .replace(/&lt;#\d+&gt;/g, `<span class="dc-mention">${ui.discord.mentionChannel}</span>`)
    .replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, '<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>')
    .replace(/`([^`]+)`/g, '<code>$1</code>')
    .replace(/\|\|(.+?)\|\|/g, '<span class="dc-spoiler">$1</span>')
    .replace(/\*\*(.+?)\*\*/g, '<b>$1</b>')
    .replace(/__(.+?)__/g, '<u>$1</u>')
    .replace(/\*(.+?)\*/g, '<i>$1</i>')
    .replace(/~~(.+?)~~/g, '<s>$1</s>');
}

function textHtml(lines: string[]) {
  let out = '', list = '';
  for (const l of lines) {
    const li = l.match(/^([-*]|\d+\.) (.*)$/);
    const kind = li ? (li[1].endsWith('.') ? 'ol' : 'ul') : '';
    if (list && list !== kind) { out += `</${list}>`; list = ''; }
    if (li) {
      if (!list) { out += `<${kind}>`; list = kind; }
      out += `<li>${inline(li[2])}</li>`;
      continue;
    }
    let m;
    if ((m = l.match(/^### (.*)$/))) out += `<h3>${inline(m[1])}</h3>`;
    else if ((m = l.match(/^## (.*)$/))) out += `<h2>${inline(m[1])}</h2>`;
    else if ((m = l.match(/^# (.*)$/))) out += `<h1>${inline(m[1])}</h1>`;
    else if ((m = l.match(/^-# (.*)$/))) out += `<small>${inline(m[1])}</small>`;
    else if ((m = l.match(/^> (.*)$/))) out += `<blockquote>${inline(m[1])}</blockquote>`;
    else out += `<p>${inline(l)}</p>`;
  }
  if (list) out += `</${list}>`;
  return `<div class="dc-text">${out}</div>`;
}

function hue(s: string) {
  let h = 0;
  for (const c of s) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return h;
}

// an image tile; if the picture can't load, the tile keeps its file name on a tinted background
function media(url: string | undefined, cls: string, a: Attrs = {}) {
  const h = hue(url || 'x'), h1 = 190 + h % 40, h2 = 205 + (h >> 4) % 40;
  const name = (url || '').split(/[/?#]/).filter(Boolean).pop() || 'image';
  const spoiler = String(a.spoiler).toLowerCase() === 'true';
  const img = url && isUrl(url) ? `<img src="${esc(url)}" alt="${esc(a.description || '')}" loading="lazy">` : '';
  return `<div class="${cls} dc-ph${spoiler ? ' sp' : ''}" style="background:linear-gradient(135deg,hsl(${h1} 32% 30%),hsl(${h2} 38% 18%))">${img}<span>${esc(name)}</span>${spoiler ? `<b class="dc-spl">${ui.discord.spoiler}</b>` : ''}</div>`;
}
if (typeof window !== 'undefined') {
  addEventListener('error', e => {
    const t = e.target;
    if (t instanceof HTMLImageElement && t.matches('.dc-ph > img, .dc-av > img, .dc-cemoji > img')) t.remove();
  }, true);
  addEventListener('click', e => {
    (e.target as Element).closest?.('.dc-ph.sp, .dc-spoiler')?.classList.add('rev');
  });
}

// same forms the bot accepts: <:name:id>, <a:name:id>, and the bracketless name:id / a:name:id
function emojiHtml(e: string) {
  if (!e) return '';
  const m = e.match(/^<?(?:(a)?:)?([^:<>]+):(\d+)>?$/);
  return m ? customEmoji(m[2], m[3], !!m[1]) : `<span>${esc(e)}</span>`;
}

function btnHtml(b: Button, opts: RenderOpts) {
  let color = b.color as string;
  if (opts.stateful && b.kind === 'role') color = opts.has?.has(b.key) ? (opts.on || 'blurple') : (opts.off || 'grey');
  const inner = `${emojiHtml(b.emoji)}${b.label ? `<span>${inline(b.label)}</span>` : ''}${b.kind === 'url' ? LINK : ''}`;
  if (b.kind === 'url' && !b.disabled && isUrl(b.url)) {
    return `<a class="dc-btn c-grey" href="${esc(b.url!)}" target="_blank" rel="noopener noreferrer">${inner}</a>`;
  }
  const cls = `dc-btn c-${b.kind === 'url' ? 'grey' : color}${b.disabled ? ' dis' : ''}`;
  return `<button type="button" class="${cls}" data-kind="${b.kind}" data-key="${esc(b.key || '')}" data-label="${esc(b.label || b.emoji)}" data-mode="${b.mode}"${b.disabled ? ' aria-disabled="true"' : ''}>${inner}</button>`;
}

export function render(comps: Comp[], opts: RenderOpts = {}) {
  return comps.map(c => {
    switch (c.t) {
      case 'text': return textHtml(c.lines);
      case 'sep': return `<div class="dc-sep ${c.size}${c.visible ? '' : ' inv'}"></div>`;
      case 'row': return `<div class="dc-row">${c.btns.map(b => btnHtml(b, opts)).join('')}</div>`;
      case 'gallery': {
        const k = c.items.length;
        return `<div class="dc-gal${k === 1 ? ' one' : ''}" data-n="${k}" style="--cols:${k === 1 ? 1 : k === 2 || k === 4 ? 2 : 3}">${c.items.map(it => media(it.url, 'dc-img', it)).join('')}</div>`;
      }
      case 'section': {
        const acc = !c.acc ? '' : c.acc.t === 'thumb' ? media(c.acc.a.url, 'dc-thumb', c.acc.a) : btnHtml(c.acc.b, opts);
        return `<div class="dc-section">${textHtml(c.texts)}<div>${acc}</div></div>`;
      }
    }
  }).join('');
}

// a whole message: avatar, name, APP tag and timestamp around the rendered body
export function messageHtml(meta: Parsed['meta'], body: string, extra: { time?: string; edited?: boolean; foot?: string } = {}) {
  const name = meta.webhook?.name || 'Roler', avatar = meta.webhook?.avatar;
  const av = isUrl(avatar)
    ? `<div class="dc-av wh"><img src="${esc(avatar!)}" alt="">${esc(name[0].toUpperCase())}</div>`
    : meta.webhook?.name
      ? `<div class="dc-av wh">${esc(name[0].toUpperCase())}</div>`
      : `<div class="dc-av"><img src="/logo.png" alt=""></div>`;
  return `<div class="dc-msg">${av}<div class="dc-main"><div class="dc-head"><b>${esc(name)}</b><em>APP</em><time>${extra.time || now()}</time>${extra.edited ? `<span class="ed">${ui.discord.edited}</span>` : ''}</div><div class="dc-body">${body}</div>${extra.foot || ''}</div></div>`;
}

// syntax colors for the editors and template views
export function highlight(src: string) {
  const tag = (s: string) => s.replace(/\[(\/?)([a-zA-Z]+)([^\]\n]*)\]/g, (_, sl: string, name: string, rest: string) =>
    `<span class="h-tag">[${sl}${name}</span>${rest.replace(/(\w+)=(&quot;[^&\n]*?&quot;|&lt;\S*?&gt;|[^\s]+)/g, '<span class="h-attr">$1=</span><span class="h-val">$2</span>')}<span class="h-tag">]</span>`);
  return esc(src).split('\n').map(l => {
    if (/^(#{1,3}|-#) /.test(l)) return `<span class="h-head">${tag(l)}</span>`;
    if (l.trim() === '---') return `<span class="h-tag">${l}</span>`;
    return tag(l);
  }).join('\n') + '\n';
}
