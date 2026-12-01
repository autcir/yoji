import { Fragment, type ReactElement, type ReactNode } from 'react';
import { marked, type Token, type Tokens } from 'marked';

function safeHref(raw: string | undefined): string | null {
  if (!raw) return null;
  try {
    const parsed = new URL(raw);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') return parsed.toString();
    return null;
  } catch {
    return null;
  }
}

function renderInline(tokens: Token[] | undefined, keyPrefix: string): ReactNode[] {
  if (!tokens) return [];
  return tokens.map((token, idx) => {
    const k = `${keyPrefix}-${idx}`;
    switch (token.type) {
      case 'text':
        return <Fragment key={k}>{(token as Tokens.Text).text}</Fragment>;
      case 'strong':
        return <strong key={k}>{renderInline((token as Tokens.Strong).tokens, k)}</strong>;
      case 'em':
        return <em key={k}>{renderInline((token as Tokens.Em).tokens, k)}</em>;
      case 'codespan':
        return <code key={k}>{(token as Tokens.Codespan).text}</code>;
      case 'del':
        return <del key={k}>{renderInline((token as Tokens.Del).tokens, k)}</del>;
      case 'br':
        return <br key={k} />;
      case 'link': {
        const linkToken = token as Tokens.Link;
        const href = safeHref(linkToken.href);
        const label = renderInline(linkToken.tokens, k);
        if (!href) return <span key={k}>{label}</span>;
        return (
          <a key={k} href={href} target="_blank" rel="noopener noreferrer">
            {label}
          </a>
        );
      }
      default:
        return <Fragment key={k}>{'raw' in token ? String(token.raw) : ''}</Fragment>;
    }
  });
}

function renderBlocks(tokens: Token[], keyPrefix: string): ReactNode[] {
  return tokens.map((token, idx) => {
    const k = `${keyPrefix}-${idx}`;
    switch (token.type) {
      case 'heading': {
        const h = token as Tokens.Heading;
        const content = renderInline(h.tokens, k);
        if (h.depth === 1) return <h1 key={k}>{content}</h1>;
        if (h.depth === 2) return <h2 key={k}>{content}</h2>;
        return <h3 key={k}>{content}</h3>;
      }
      case 'paragraph':
        return <p key={k}>{renderInline((token as Tokens.Paragraph).tokens, k)}</p>;
      case 'code':
        return (
          <pre key={k}>
            <code>{(token as Tokens.Code).text}</code>
          </pre>
        );
      case 'blockquote':
        return (
          <blockquote key={k} style={{ margin: '0 0 10px', paddingLeft: 12, borderLeft: '2px solid var(--cc-border-strong)' }}>
            {renderBlocks((token as Tokens.Blockquote).tokens ?? [], k)}
          </blockquote>
        );
      case 'list': {
        const list = token as Tokens.List;
        const items = list.items.map((item, i) => (
          <li key={`${k}-li-${i}`}>{renderBlocks(item.tokens ?? [], `${k}-li-${i}`)}</li>
        ));
        return list.ordered ? <ol key={k}>{items}</ol> : <ul key={k}>{items}</ul>;
      }
      case 'text': {
        const txt = token as Tokens.Text;
        return <Fragment key={k}>{txt.tokens ? renderInline(txt.tokens, k) : txt.text}</Fragment>;
      }
      case 'hr':
        return <hr key={k} style={{ border: 'none', borderTop: '1px solid var(--cc-border)', margin: '12px 0' }} />;
      case 'space':
        return null;
      default:
        return <p key={k}>{'raw' in token ? String(token.raw) : ''}</p>;
    }
  });
}

export function MarkdownView({ markdown }: { markdown: string }): ReactElement {
  const tokens = marked.lexer(markdown || '');
  return <div className="cc-md">{renderBlocks(tokens, 'md')}</div>;
}
