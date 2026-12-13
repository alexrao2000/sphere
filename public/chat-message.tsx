import type { ReactNode } from 'react';
import { flushSync } from 'react-dom';
import { createRoot, type Root } from 'react-dom/client';
import { Icon } from './icon.tsx';

type MessagePart = string | { label: string; icon?: string };
type Insight = { summary: string; detail: string; threshold: string | 0 | undefined };
const roots = new WeakMap<HTMLElement, Root>();

function mountFrame(article: HTMLElement, content: ReactNode) {
  const root = createRoot(article);
  roots.set(article, root);
  flushSync(() => root.render(content));
  return article;
}

export function unmountMessageFrame(article: HTMLElement) {
  roots.get(article)?.unmount();
  roots.delete(article);
}

function CopyMessage({ index, placeholder = false }: { index: number; placeholder?: boolean }) {
  if (!navigator.clipboard) return null;
  return <div className={placeholder ? 'message-actions placeholder' : 'message-actions'}>
    <button className="bare-icon ds-focus" type="button" data-copy={index} aria-label="Copy message" title="Copy message">
      <Icon name="copy" />
    </button>
  </div>;
}

export function mountAssistant() {
  const article = document.createElement('article');
  article.className = 'message agent-message';
  article.setAttribute('aria-busy', 'true');
  article.setAttribute('aria-live', 'off');
  return mountFrame(article, <>
    <div className="reply-thinking"><span>Thinking…</span></div>
    <p className="reply-timing" hidden />
    <details className="decision-trace" hidden>
      <summary className="ds-focus" data-chat-topic="chat activity">
        <span className="trace-label">Activity</span><Icon name="chevron-right" className="trace-chevron" />
      </summary>
      <div className="trace-body">
        <section className="trace-scope" aria-label="Interpreted scope" hidden>
          <strong>What Julie Analyzed</strong><div className="trace-scope-text" />
        </section>
        <section className="trace-actions" hidden>
          <strong>How Julie Reached the Answer</strong>
          <p className="trace-approach" hidden />
          <ul className="trace-steps" role="list" aria-label="Activity steps" />
        </section>
        <p className="trace-id" hidden>Trace ID <code /></p>
      </div>
    </details>
    <header className="reply-head" hidden>
      <div className="confidence"><span /><strong data-chat-topic="chat confidence">Julie</strong></div>
    </header>
    <p className="interpretation-label" hidden>I’m reading this as</p>
    <div className="reply-interpretation" />
    <div className="reply-text" />
    <div className="reply-controls" />
    <CopyMessage index={0} placeholder />
  </>);
}

export function mountUserMessage(parts: readonly MessagePart[], index: number) {
  const article = document.createElement('article');
  article.className = 'message user-message';
  article.setAttribute('aria-label', 'Your message');
  return mountFrame(article, <>
    <p>{parts.map((part, position) => typeof part === 'string' ? part :
      <span className="component-chip" key={position}>
        <Icon className="component-icon" name={part.icon || 'stack'} />
        <strong title={part.label}>{part.label}</strong>
      </span>)}</p>
    <CopyMessage index={index} />
  </>);
}

export function mountInsightMessage({ summary, detail, threshold }: Insight, href: string, index: number) {
  const article = document.createElement('article');
  article.className = 'message insight-message';
  article.dataset.entryIndex = String(index);
  article.setAttribute('aria-label', 'Live insight');
  return mountFrame(article, <>
    <div className="insight-title"><Icon name="trend" /><span data-chat-topic="live insights">Live insight</span></div>
    <p><strong>{summary}</strong></p>
    <p>{detail}{threshold ? ` ${threshold}` : ''}</p>
    <p><a className="chat-table-link ds-focus" data-transaction-view href={href}>View the triggering transaction</a></p>
    <CopyMessage index={index} />
  </>);
}

export function mountFailedMessage(message: string | undefined, index: number) {
  const article = document.createElement('article');
  article.className = 'message error-message';
  return mountFrame(article, <>
    <p>{message}</p>
    <button className="compact-choice ds-focus" type="button" data-retry={index}>Retry</button>
  </>);
}
