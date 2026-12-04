// The small part of Markdown that Turn into writes, drawn as the page's own text: headings,
// paragraphs, numbered and bulleted lists, **bold**, `code` and links (as plain text). A time
// written as [m:ss] plays the video from there. Everything is escaped first.
import { esc } from '../shared/dom.js';

const seconds = (time) => {
  const [m, s] = time.split(':').map(Number);
  return m * 60 + s;
};

function inline(text) {
  return esc(text)
    .replace(/\[(\d{1,3}:\d\d)\](?!\()/g, (_, t) =>
      `<button class="ts" data-seek="${seconds(t)}" title="Play from ${t}">${t}</button>`,
    )
    .replace(/\[([^\]]+)\]\((?:[^)\s]+)\)/g, '<span class="doc-link">$1</span>')
    .replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>')
    .replace(/`([^`]+)`/g, '<code>$1</code>');
}

export function markdown(source = '') {
  const out = [];
  let list = null; // 'ol' | 'ul' while a list is open
  let para = [];
  const flushPara = () => {
    if (para.length) out.push(`<p>${inline(para.join(' '))}</p>`);
    para = [];
  };
  const closeList = () => {
    if (list) out.push(`</${list}>`);
    list = null;
  };
  for (const raw of String(source).split('\n')) {
    const line = raw.trimEnd();
    const heading = /^(#{1,3})\s+(.*)$/.exec(line);
    const ordered = /^\s*\d+[.)]\s+(.*)$/.exec(line);
    const bullet = /^\s*[-*]\s+(.*)$/.exec(line);
    if (!line.trim()) {
      flushPara();
      closeList();
    } else if (heading) {
      flushPara();
      closeList();
      const level = heading[1].length === 1 ? 2 : 3;
      out.push(`<h${level}>${inline(heading[2])}</h${level}>`);
    } else if (ordered || bullet) {
      flushPara();
      const kind = ordered ? 'ol' : 'ul';
      if (list !== kind) {
        closeList();
        out.push(`<${kind}>`);
        list = kind;
      }
      out.push(`<li>${inline((ordered || bullet)[1])}</li>`);
    } else if (list && /^\s{2,}\S/.test(raw)) {
      // A line that continues the list item above it.
      out[out.length - 1] = out[out.length - 1].replace(/<\/li>$/, ` ${inline(line.trim())}</li>`);
    } else {
      closeList();
      para.push(line.trim());
    }
  }
  flushPara();
  closeList();
  return out.join('');
}
