import React from 'react';
import { Link } from 'react-router-dom';

// A tiny, safe formatter for the assistant's replies: paragraphs, "- " and "1. " lists (an indented item becomes a
// sub-item of the one above), **bold**, *italic*, and job references like "#12" turned into links to that job.
// It builds React elements (never raw HTML), so text from the AI or a job posting can never inject markup or scripts.

const INLINE = /(\*\*[^*\n]+\*\*|\*[^*\s][^*\n]*\*|#\d+\b)/g;
const LIST_ITEM = /^(\s*)(?:[-*•]|(\d+)[.)])\s+(.*)$/;

const inline = (text, key) =>
  text.split(INLINE).filter(Boolean).map((part, i) => {
    const k = `${key}-${i}`;
    if (part.length > 4 && part.startsWith('**') && part.endsWith('**')) return <strong key={k}>{part.slice(2, -2)}</strong>;
    if (part.length > 2 && part.startsWith('*') && part.endsWith('*')) return <em key={k}>{part.slice(1, -1)}</em>;
    if (/^#\d+$/.test(part)) return <Link key={k} to={`/jobs/${part.slice(1)}`}>{part}</Link>;
    return part;
  });

// Text -> blocks: {kind: 'p', lines} or {kind: 'list', ordered, start, items: [{text, children: list|null}]}
const parse = (text) => {
  const blocks = [];
  let paragraph = [];
  let list = null;
  const endParagraph = () => { if (paragraph.length) blocks.push({ kind: 'p', lines: paragraph }); paragraph = []; };
  const endList = () => { if (list) blocks.push(list); list = null; };

  for (const line of (text || '').split('\n')) {
    const item = line.match(LIST_ITEM);
    const indented = /^\s{2,}/.test(line);
    if (!line.trim()) {
      endParagraph();
      continue;   // a blank line inside a list does not end it (the next item continues the numbering)
    }
    if (item) {
      endParagraph();
      const ordered = item[2] !== undefined;
      const last = list?.items[list.items.length - 1];
      if (item[1].length >= 2 && last) {                 // indented item: sub-item of the previous one
        if (!last.children || last.children.ordered !== ordered) {
          last.children = { kind: 'list', ordered, start: ordered ? Number(item[2]) : 1, items: [] };
        }
        last.children.items.push({ text: item[3], children: null });
      } else {
        if (!list || list.ordered !== ordered) {
          endList();
          list = { kind: 'list', ordered, start: ordered ? Number(item[2]) : 1, items: [] };
        }
        list.items.push({ text: item[3], children: null });
      }
    } else if (indented && list) {                       // continuation line of the last item
      const last = list.items[list.items.length - 1];
      const target = last.children ? last.children.items[last.children.items.length - 1] : last;
      target.text += ` ${line.trim()}`;
    } else {
      endList();
      paragraph.push(line);
    }
  }
  endParagraph();
  endList();
  return blocks;
};

const ListBlock = ({ list, k }) => {
  const Tag = list.ordered ? 'ol' : 'ul';
  return (
    <Tag start={list.ordered && list.start !== 1 ? list.start : undefined}>
      {list.items.map((item, i) => (
        <li key={i}>
          {inline(item.text, `${k}-${i}`)}
          {item.children && <ListBlock list={item.children} k={`${k}-${i}c`} />}
        </li>
      ))}
    </Tag>
  );
};

const RichText = ({ text }) => (
  <div className="rich-text">
    {parse(text).map((block, b) => (block.kind === 'list'
      ? <ListBlock key={b} list={block} k={b} />
      : (
        <p key={b}>
          {block.lines.map((line, i) => <React.Fragment key={i}>{i > 0 && <br />}{inline(line, `${b}-${i}`)}</React.Fragment>)}
        </p>
      )))}
  </div>
);

export default RichText;
