import React from "react";
import ReactMarkdown, { type Components } from "react-markdown";
import rehypeHighlight from "rehype-highlight";
import rehypeKatex from "rehype-katex";
import remarkGfm from "remark-gfm";
import remarkMath from "remark-math";

const components: Components = {
  h1: ({ children }) => <h1 className="mb-2 mt-4 text-2xl font-semibold">{children}</h1>,
  h2: ({ children }) => <h2 className="mb-2 mt-4 text-xl font-semibold">{children}</h2>,
  h3: ({ children }) => <h3 className="mb-2 mt-3 text-lg font-semibold">{children}</h3>,
  h4: ({ children }) => <h4 className="mb-1 mt-3 font-semibold">{children}</h4>,
  h5: ({ children }) => <h5 className="mb-1 mt-2 font-semibold">{children}</h5>,
  h6: ({ children }) => <h6 className="mb-1 mt-2 font-semibold text-gray-300">{children}</h6>,
  p: ({ children }) => <p className="whitespace-pre-wrap">{children}</p>,
  a: ({ href, children }) => {
    try {
      const url = new URL(href ?? "");
      if (url.protocol === "http:" || url.protocol === "https:") return <a href={url.toString()} target="_blank" rel="noopener noreferrer" className="text-purple-300 underline">{children}</a>;
    } catch { /* Render malformed or unsafe links as plain text. */ }
    return <span>{children}</span>;
  },
  ul: ({ children }) => <ul className="list-disc space-y-1 pl-6">{children}</ul>,
  ol: ({ children }) => <ol className="list-decimal space-y-1 pl-6">{children}</ol>,
  li: ({ children }) => <li>{children}</li>,
  blockquote: ({ children }) => <blockquote className="border-l-2 border-purple-400 pl-3 text-gray-200">{children}</blockquote>,
  table: ({ children }) => <div className="overflow-x-auto"><table className="min-w-full border-collapse text-sm">{children}</table></div>,
  th: ({ children }) => <th className="border border-gray-500 px-2 py-1 text-left">{children}</th>,
  td: ({ children }) => <td className="border border-gray-600 px-2 py-1 align-top">{children}</td>,
  pre: ({ children }) => <pre className="overflow-x-auto rounded-lg bg-black/50 p-3 text-sm leading-6">{children}</pre>,
  code: ({ className, children, ...props }) => <code className={`${className ?? ""} rounded bg-black/30 px-1 py-0.5 font-mono text-sm`} {...props}>{children}</code>,
};

export default function MessageContent({ content }: { content: string }) {
  return <div className="space-y-2 break-words">
    <ReactMarkdown
      remarkPlugins={[remarkGfm, remarkMath]}
      rehypePlugins={[rehypeKatex, rehypeHighlight]}
      components={components}
    >{content}</ReactMarkdown>
  </div>;
}
