/**
 * 把实际发送给上游生图模型的最终提示词，整理成适合人阅读的分段结构。
 * 仅用于界面展示，不改变真正发送给上游的提示词。
 */

export interface PromptDisplaySection {
  title?: string;
  lines: string[];
}

const DATA_URL_RE = /data:image\/[a-z0-9.+-]+;base64,[A-Za-z0-9+/=\s]+/gi;
const HTML_TAG_RE = /<\/?[a-zA-Z][^>\n]{0,80}>/g;

/** 去掉不可读的图片数据、HTML 标签与多余空白 */
export function cleanPromptForDisplay(raw: string): string {
  return (raw || "")
    .replace(DATA_URL_RE, "[图片数据已省略]")
    .replace(HTML_TAG_RE, "")
    .replace(/\r\n/g, "\n")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/**
 * 按行拆成分段：`【标题】正文` 变成带标题的段落，其余行归入当前段落。
 * 同时剥掉 Markdown 的 `#`、`**` 和列表前缀，避免展示成原始标记。
 */
export function splitPromptSections(raw: string): PromptDisplaySection[] {
  const cleaned = cleanPromptForDisplay(raw);
  if (!cleaned) return [];

  const sections: PromptDisplaySection[] = [];
  const pushLine = (text: string) => {
    if (sections.length === 0) sections.push({ lines: [] });
    sections[sections.length - 1].lines.push(text);
  };

  for (const rawLine of cleaned.split("\n")) {
    let line = rawLine.trim();
    if (!line) continue;
    line = line
      .replace(/^#{1,6}\s+/, "")
      .replace(/^\*\*(.+)\*\*$/, "$1")
      .replace(/^[-*•]\s+/, "");

    const headingMatch = line.match(/^【([^】]{1,40})】\s*(.*)$/);
    if (headingMatch) {
      const [, title, rest] = headingMatch;
      if (rest.trim()) {
        sections.push({ title: title.trim(), lines: [rest.trim()] });
      } else {
        sections.push({ title: title.trim(), lines: [] });
      }
      continue;
    }
    pushLine(line);
  }

  return sections;
}
