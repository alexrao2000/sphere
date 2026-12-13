import { useLayoutEffect, useRef } from 'react';
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';

type Conversation = { id: string; title: string; current: boolean };

function ConversationButton({ conversation }: { conversation: Conversation }) {
  const viewport = useRef<HTMLSpanElement>(null);
  const label = useRef<HTMLSpanElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => {
    const frame = viewport.current;
    const text = label.current;
    const row = button.current;
    if (!frame || !text || !row) return;
    function measure() {
      if (!frame || !text || !row) return;
      if (frame.clientWidth > 0 && text.offsetWidth > frame.clientWidth) row.dataset.tooltip = conversation.title;
      else delete row.dataset.tooltip;
    }
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(frame);
    return () => observer.disconnect();
  }, [conversation.title]);

  return <button ref={button} type="button" className="chat-history-item ds-focus" data-chat-topic="conversation history"
    data-conversation={conversation.id} aria-current={conversation.current ? 'true' : undefined}
    data-tooltip-side="" data-tooltip-hover-delay="800">
    <span className="chat-history-viewport" ref={viewport}><span className="chat-history-title" ref={label}>{conversation.title}</span></span>
  </button>;
}

export function mountConversationHistory(container: HTMLElement) {
  const root = createRoot(container);
  return (conversations: Conversation[]) => {
    flushSync(() => root.render(conversations.length
      ? conversations.map(conversation => <ConversationButton key={conversation.id} conversation={conversation} />)
      : <p>No conversations yet</p>));
  };
}

export function mountChatSuggestions(container: HTMLElement, suggestions: readonly string[]) {
  const root = createRoot(container);
  flushSync(() => root.render(<>
    <button type="button" className="suggestion ds-focus" data-chat-topic="the transaction form" data-transaction-suggestion="">
      I’d like to log a new transaction.
    </button>
    {suggestions.map(prompt => <button type="button" className="suggestion ds-focus" data-chat-topic="chat suggestions"
      data-suggestion={prompt} key={prompt}>{prompt}</button>)}
  </>));
}
