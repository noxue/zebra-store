import DOMPurify from 'dompurify'

const INSTRUCTION_SANITIZE = {
  ALLOWED_TAGS: ['p', 'br', 'strong', 'em', 'u', 's', 'code', 'pre', 'blockquote', 'ul', 'ol', 'li', 'a', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'span', 'div', 'img', 'hr'],
  ALLOWED_ATTR: ['href', 'src', 'alt', 'title'],
  FORBID_ATTR: ['style', 'class', 'id'],
  ALLOW_DATA_ATTR: false,
  ALLOWED_URI_REGEXP: /^(?:https?:|mailto:|tel:|#|\/(?!\/))/i,
}

const webUrl = (text: string): URL | undefined => {
  if (!/^https?:\/\//i.test(text)) return
  try {
    const url = new URL(text)
    if (!url.username && !url.password) return url
  } catch {
    // Leave malformed URLs as text.
  }
}

const trimUrlPunctuation = (text: string) => {
  let url = text.replace(/[.,!?;:]+$/, '')
  for (const [open, close] of [['(', ')'], ['[', ']'], ['{', '}']] as const) {
    let unmatched = url.split(close).length - url.split(open).length
    while (unmatched > 0 && url.endsWith(close)) {
      url = url.slice(0, -1)
      unmatched--
    }
  }
  return url
}

export function deliveryInstructionsHtml(html: string): string {
  const content = document.createElement('div')
  content.append(DOMPurify.sanitize(html, { ...INSTRUCTION_SANITIZE, RETURN_DOM_FRAGMENT: true }))
  const walker = document.createTreeWalker(content, NodeFilter.SHOW_TEXT)
  const textNodes: Text[] = []
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (!node.parentElement?.closest('a')) textNodes.push(node as Text)
  }

  for (const node of textNodes) {
    const text = node.data
    const linked = document.createDocumentFragment()
    let end = 0
    for (const match of text.matchAll(/https?:\/\/[^\s<>"'`，。！？；：、…（）【】《》「」『』]+/gi)) {
      const label = trimUrlPunctuation(match[0])
      const url = webUrl(label)
      if (!url) continue
      linked.append(text.slice(end, match.index))
      const link = document.createElement('a')
      link.href = url.href
      link.textContent = label
      linked.append(link)
      end = match.index + label.length
    }
    if (end) {
      linked.append(text.slice(end))
      node.replaceWith(linked)
    }
  }

  for (const link of content.querySelectorAll<HTMLAnchorElement>('a[href]')) {
    if (!webUrl(link.getAttribute('href') || '')) continue
    link.target = '_blank'
    link.rel = 'noopener noreferrer'
  }
  return content.innerHTML
}

export function deliveryInstructionsText(html: string): string {
  const withBreaks = html.replace(/<br\s*\/?\s*>/gi, '\n').replace(/<\/(?:p|div|li|h[1-6])\s*>/gi, '\n')
  const content = DOMPurify.sanitize(withBreaks, {
    ALLOWED_TAGS: ['a'],
    ALLOWED_ATTR: ['href'],
    RETURN_DOM_FRAGMENT: true,
  })
  for (const link of content.querySelectorAll<HTMLAnchorElement>('a[href]')) {
    const url = link.getAttribute('href')?.trim() || ''
    const label = link.textContent.trim()
    if (webUrl(url) && !label.includes(url)) link.append(label ? ` (${url})` : url)
  }
  return content.textContent.trim()
}
